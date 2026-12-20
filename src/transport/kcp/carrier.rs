//! The datagram socket KCP rides on: UDP for `transport = "kcp"`, the raw IPv4 TCP
//! carrier for `transport = "paqet"`. Everything above this file (protection, KCP, FEC,
//! datagrams, keepalive, demultiplexing) is shared unchanged.

use std::io;
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::Arc;

use tokio::net::UdpSocket;
use tracing::debug;

use crate::transport::mark_dscp;

#[cfg(target_os = "linux")]
use crate::transport::paqet::raw;

/// One socket for one KCP or Paqet stream: a Datagram-type interface over either a UDP
/// socket or a Linux raw IPv4 socket. Cloning is cheap (the underlying socket is shared).
#[derive(Clone)]
pub(crate) struct PacketSocket {
    kind: Kind,
    local: SocketAddr,
    peer: Option<SocketAddr>,
}

#[derive(Clone)]
enum Kind {
    Udp(Arc<UdpSocket>),
    #[cfg(target_os = "linux")]
    Paqet(Arc<raw::RawSocket>),
}

impl PacketSocket {
    /// Binds a UDP socket for the listening side.
    pub(crate) fn udp_bind(addr: SocketAddr, buffer: usize, dscp: Option<u8>) -> io::Result<Self> {
        let socket = bind_udp(addr, buffer, dscp)?;
        let local = socket.local_addr()?;
        Ok(Self {
            kind: Kind::Udp(Arc::new(socket)),
            local,
            peer: None,
        })
    }

    /// Binds and connects a UDP socket for the dialing side.
    pub(crate) async fn udp_connect(
        peer: SocketAddr,
        buffer: usize,
        dscp: Option<u8>,
    ) -> io::Result<Self> {
        let local = match peer {
            SocketAddr::V4(_) => SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0)),
            SocketAddr::V6(_) => SocketAddr::from((Ipv6Addr::UNSPECIFIED, 0)),
        };
        let socket = bind_udp(local, buffer, dscp)?;
        let local = socket.local_addr()?;
        socket.connect(peer).await?;
        Ok(Self {
            kind: Kind::Udp(Arc::new(socket)),
            local,
            peer: Some(peer),
        })
    }

    /// Binds the raw socket listener (Linux IPv4 only).
    pub(crate) fn paqet_listen(
        addr: SocketAddr,
        buffer: usize,
        dscp: Option<u8>,
    ) -> io::Result<Self> {
        #[cfg(target_os = "linux")]
        {
            let socket = Arc::new(raw::RawSocket::listen(addr, buffer, dscp)?);
            let local = socket.local_addr();
            Ok(Self {
                kind: Kind::Paqet(socket),
                local,
                peer: None,
            })
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = (addr, buffer, dscp);
            Err(unsupported())
        }
    }

    /// Creates the dialing side of the raw carrier (Linux IPv4 only).
    pub(crate) fn paqet_dial(
        peer: SocketAddr,
        buffer: usize,
        dscp: Option<u8>,
    ) -> io::Result<Self> {
        #[cfg(target_os = "linux")]
        {
            let socket = Arc::new(raw::RawSocket::dial(peer, buffer, dscp)?);
            let local = socket.local_addr();
            Ok(Self {
                kind: Kind::Paqet(socket),
                local,
                peer: Some(peer),
            })
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = (peer, buffer, dscp);
            Err(unsupported())
        }
    }

    pub(crate) fn local_addr(&self) -> SocketAddr {
        self.local
    }

    pub(crate) fn peer_addr(&self) -> Option<SocketAddr> {
        self.peer
    }

    pub(crate) fn is_paqet(&self) -> bool {
        match &self.kind {
            Kind::Udp(_) => false,
            #[cfg(target_os = "linux")]
            Kind::Paqet(_) => true,
        }
    }

    /// The next packet from the configured peer.
    pub(crate) async fn recv(&self, buf: &mut [u8]) -> io::Result<usize> {
        match &self.kind {
            Kind::Udp(socket) => socket.recv(buf).await,
            #[cfg(target_os = "linux")]
            Kind::Paqet(socket) => socket.recv(buf).await.map(|(len, _)| len),
        }
    }

    /// Waits for packets and hands each to `each` with its sender: what one system call
    /// read (several packets on Linux over UDP, see [`crate::recv_batch`]). `buf` is the
    /// raw carrier's buffer, one packet at a time.
    pub(crate) async fn recv_many(
        &self,
        receiver: &mut crate::recv_batch::Receiver,
        buf: &mut [u8],
        #[cfg_attr(not(target_os = "linux"), allow(unused_mut))] mut each: impl FnMut(
            &mut [u8],
            SocketAddr,
        ),
    ) -> io::Result<()> {
        match &self.kind {
            Kind::Udp(socket) => {
                let _ = &buf;
                receiver.recv(socket, each).await
            }
            #[cfg(target_os = "linux")]
            Kind::Paqet(socket) => {
                let (n, from) = socket.recv(buf).await?;
                each(&mut buf[..n], from);
                Ok(())
            }
        }
    }

    /// Sends to the configured peer without waiting. `scratch` is reusable packet space
    /// for the raw carrier; UDP ignores it.
    pub(crate) fn try_send(&self, payload: &[u8], _scratch: &mut Vec<u8>) -> io::Result<usize> {
        match &self.kind {
            Kind::Udp(socket) => socket.try_send(payload),
            #[cfg(target_os = "linux")]
            Kind::Paqet(socket) => socket.try_send(payload, _scratch),
        }
    }

    /// Whether packets are worth holding for [`PacketSocket::try_send_many`]: UDP (one
    /// system call per batch on Linux). The raw carrier builds a TCP segment per packet.
    pub(crate) fn sends_in_batches(&self) -> bool {
        matches!(self.kind, Kind::Udp(_))
    }

    /// Sends the packets of `data` (`lens` gives their lengths, in order) to `peer`, or to
    /// the configured peer, without waiting; returns how many went out. On Linux over UDP
    /// one `sendmmsg` call sends them all; elsewhere it is one call per packet. A full
    /// socket buffer stops it, as it would stop a single send: KCP resends what was lost.
    pub(crate) fn try_send_many(
        &self,
        data: &[u8],
        lens: &[usize],
        peer: Option<SocketAddr>,
        scratch: &mut Vec<u8>,
    ) -> usize {
        #[cfg(target_os = "linux")]
        if let Kind::Udp(socket) = &self.kind {
            return send_mmsg(socket, data, lens, peer);
        }
        let mut sent = 0;
        let mut at = 0;
        for &len in lens {
            let packet = &data[at..at + len];
            at += len;
            let result = match peer {
                Some(peer) => self.try_send_to(packet, peer, scratch),
                None => self.try_send(packet, scratch),
            };
            if result.is_err() {
                break;
            }
            sent += 1;
        }
        sent
    }

    /// Sends to `peer` without waiting.
    pub(crate) fn try_send_to(
        &self,
        payload: &[u8],
        peer: SocketAddr,
        _scratch: &mut Vec<u8>,
    ) -> io::Result<usize> {
        match &self.kind {
            Kind::Udp(socket) => socket.try_send_to(payload, peer),
            #[cfg(target_os = "linux")]
            Kind::Paqet(socket) => socket.try_send_to(payload, peer, _scratch),
        }
    }
}

/// Packets per `sendmmsg` call (a batch with more is sent in several calls).
#[cfg(target_os = "linux")]
const MMSG_BATCH: usize = 64;

/// `sendmmsg` over a UDP socket that does not block; returns how many packets went out.
#[cfg(target_os = "linux")]
fn send_mmsg(socket: &UdpSocket, data: &[u8], lens: &[usize], peer: Option<SocketAddr>) -> usize {
    use std::os::fd::AsRawFd;
    let to = peer.map(socket2::SockAddr::from);
    let mut sent = 0;
    let mut at = 0;
    for chunk in lens.chunks(MMSG_BATCH) {
        // SAFETY: plain C structs, valid when zeroed.
        let mut iov: [libc::iovec; MMSG_BATCH] = unsafe { std::mem::zeroed() };
        let mut msgs: [libc::mmsghdr; MMSG_BATCH] = unsafe { std::mem::zeroed() };
        for (i, &len) in chunk.iter().enumerate() {
            iov[i] = libc::iovec {
                iov_base: data[at..].as_ptr() as *mut libc::c_void,
                iov_len: len,
            };
            at += len;
            let hdr = &mut msgs[i].msg_hdr;
            hdr.msg_iov = &mut iov[i];
            hdr.msg_iovlen = 1 as _;
            if let Some(to) = &to {
                hdr.msg_name = to.as_ptr() as *mut libc::c_void;
                hdr.msg_namelen = to.len();
            }
        }
        let result = socket.try_io(tokio::io::Interest::WRITABLE, || {
            // SAFETY: every message points into `data` and `to`, which outlive the call;
            // the kernel only reads them.
            let n = unsafe {
                libc::sendmmsg(
                    socket.as_raw_fd(),
                    msgs.as_mut_ptr(),
                    chunk.len() as _,
                    libc::MSG_DONTWAIT as _,
                )
            };
            if n < 0 {
                Err(io::Error::last_os_error())
            } else {
                Ok(n as usize)
            }
        });
        match result {
            Ok(n) => {
                sent += n;
                if n < chunk.len() {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    sent
}

pub(super) fn bind_udp(addr: SocketAddr, buffer: usize, dscp: Option<u8>) -> io::Result<UdpSocket> {
    let socket = std::net::UdpSocket::bind(addr)?;
    let sock = socket2::SockRef::from(&socket);
    if let Err(e) = sock
        .set_recv_buffer_size(buffer)
        .and_then(|_| sock.set_send_buffer_size(buffer))
    {
        debug!(error = %e, "could not set KCP socket buffers");
    }
    mark_dscp(&sock, dscp);
    socket.set_nonblocking(true)?;
    UdpSocket::from_std(socket)
}

#[cfg(not(target_os = "linux"))]
fn unsupported() -> io::Error {
    io::Error::new(
        io::ErrorKind::Unsupported,
        "paqet is only supported on Linux",
    )
}
