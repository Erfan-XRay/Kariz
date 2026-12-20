# پروفایل‌گیری

[English](../profiling.md) · **فارسی**

عددهای اندازه‌گیری‌شده در [کارایی](performance.md) هستند. این صفحه پیدا می‌کند CPU یک سرور واقعی کجا خرج می‌شود، تا کار روی سرعت از گران‌ترین بخش شروع شود.

## روی سرور

`perf` از پروسهٔ در حال اجرا نمونه برمی‌دارد و لازم نیست چیزی دوباره build شود. buildهای release بدون نماد (strip شده) هستند، پس تابع‌ها با آدرس نشان داده می‌شوند؛ برای دیدن نامشان با نماد build کنید (پایین‌تر).

```bash
apt install linux-tools-common linux-tools-$(uname -r)      # Debian / Ubuntu
perf top -p "$(pidof -s kariz)"                             # live: the hottest functions now
perf record -F 499 -g -p "$(pidof -s kariz)" -- sleep 30    # 30 s while the tunnel is busy
perf report --no-children                                   # read it
```

وقتی اجرایش کنید که تانل ترافیک واقعی دارد: تانل بی‌کار فقط تایمرها را نشان می‌دهد. وقتی هر تانل سرویس خودش را دارد (`kariz@NAME`)، دستور `systemctl show -p MainPID kariz@NAME` پروسه‌ای را که باید دید می‌دهد.

## نمودار شعله‌ای (flame graph)

```bash
cargo install inferno
perf script | inferno-collapse-perf | inferno-flamegraph > kariz.svg
```

جعبه‌های پهن جایی هستند که زمان خرج می‌شود. در یک تانل دنبال این‌ها بگردید:

| جعبهٔ پهن | یعنی | کجا را ببینید |
|---|---|---|
| `aes_gcm` / `chacha20_poly1305` (ring) | رمزنگاری | `encryption = "auto"` روی CPUهای دارای دستور AES، ‏AES-GCM را برمی‌دارد |
| `sendto`، `recvfrom`، `sendmsg`، `writev` | یک فراخوانی سیستمی برای هر بسته یا نوشتن | batch کردن بسته‌ها (`recvmmsg` / `sendmmsg`)، `tunnel.mux.coalesce` |
| `memcpy`، `__memmove` | کپی | به‌جای کپی، بافر دست‌به‌دست شود |
| `mi_malloc`، `mi_free` | تخصیص حافظه برای هر بسته | استفادهٔ دوباره از بافرها |
| `quinn_proto` | خود QUIC (همهٔ QUIC در فضای کاربر اجرا می‌شود) | GSO / GRO، کنترل ازدحام |
| `kcp::` | به‌روزرسانی و پنجرهٔ KCP | `kcp.interval_ms`، `kcp.window` ([راه‌اندازی Paqet](paqet.md)) |

## با نماد

نسخهٔ release را با نگه داشتن نمادها build کنید، روی نسخهٔ نصب‌شده کپی کنید، تانل را دوباره راه بیندازید و دوباره ضبط کنید:

```bash
CARGO_PROFILE_RELEASE_STRIP=false CARGO_PROFILE_RELEASE_DEBUG=1 \
  cargo build --release --target x86_64-unknown-linux-musl
```

`kariz-manager update` نسخهٔ رسمی را برمی‌گرداند.

## حافظه

`scripts/rss.sh` حافظهٔ مقیم یک تانل با تعداد زیادی اتصال بی‌کار یا جریان UDP را اندازه می‌گیرد ([کارایی](performance.md#اجرای-بنچمارکها)). روی سرور، `grep -E 'VmRSS|VmHWM' /proc/$(pidof -s kariz)/status` حافظهٔ فعلی و بیشترین حافظه‌ای را که مصرف کرده نشان می‌دهد.
