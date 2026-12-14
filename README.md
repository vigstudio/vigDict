# vigDict

**Nền tảng tra từ và học tiếng Anh, được xây dựng bằng Laravel Rust.**

vigDict kết hợp từ điển Wiktionary, phát âm nhiều vùng, luyện nghe chép chính tả và ngữ pháp trong giao diện tiếng Việt. Mục từ và bản thu đã tải được lưu trên hệ thống của bạn để học offline.

[Website](https://vigdict.com) · [Laravel Rust](https://laravel.com/rust/docs/installation) · [MIT License](LICENSE) · [Nguồn và giấy phép](THIRD_PARTY_NOTICES.md)

![Ảnh chia sẻ trang chủ vigDict](public/og/home-preview-v3.png)

## Tính năng

| Chức năng | Nội dung |
| --- | --- |
| Tra từ | Gợi ý tìm kiếm, IPA, từ loại, định nghĩa, ví dụ, bản dịch và liên kết nguồn Wiktionary. |
| Phát âm | Bản thu Wikimedia, liên kết nghe trực tuyến Oxford Anh–Mỹ và giọng tổng hợp Mỹ, Anh, Ấn Độ, Úc. |
| Luyện nghe | Nghe, chép chính tả, kiểm tra đáp án và theo dõi tiến độ. Có trình nhập 160 bài LPTD từ Compass Publishing. |
| Ngữ pháp | 16 chủ điểm, 48 câu hỏi luyện tập và đường dẫn đọc thêm. |
| Học cá nhân | Lưu từ, lịch sử tra cứu và tiến độ trên trình duyệt đang sử dụng. |
| Chia sẻ | Open Graph/Twitter và ảnh PNG 2400 × 1260 dựng theo trang hoặc mục từ. |
| Quản trị | Trang quản trị bài nghe với mật khẩu cấu hình trong môi trường. |

Dữ liệu từ điển, bản thu và model được cài riêng. Repository chứa mã nguồn, giao diện, ngữ pháp do dự án soạn và tài sản thiết kế được ghi nguồn.

## Công nghệ

| Thành phần | Công nghệ |
| --- | --- |
| Backend | **Laravel Rust 0.3.0**, Rust 1.99.0, edition 2024 |
| Database | PostgreSQL 19 |
| Cache | Redis 8.12 |
| Frontend | HTML, CSS và JavaScript thuần, phục vụ bởi ứng dụng Rust |
| Ảnh OG | Rust, image, ab_glyph, Noto Sans và Noto Serif |
| Nhập dữ liệu | Python, uv, psycopg |
| Giọng tổng hợp | Edge TTS, tùy chọn Kokoro-82M ONNX cho fallback offline |

Laravel Rust xử lý HTTP, truy vấn dữ liệu và cache. Python phục vụ nhập dữ liệu và tổng hợp giọng đọc. Dự án dùng framework Laravel Rust, không yêu cầu PHP hoặc Composer.

## Chạy trên Windows

### Chuẩn bị

Cài Git, [Rustup](https://rustup.rs/), bộ công cụ C++ MSVC, [uv](https://docs.astral.sh/uv/) và Docker Desktop với Linux containers. File `rust-toolchain.toml` chọn phiên bản Rust cho dự án. Lần cài đầu cần mạng.

Ứng dụng Rust chạy trực tiếp trên máy. Docker Compose trong chế độ phát triển chỉ chạy PostgreSQL và Redis.

### Khởi tạo và chạy

~~~powershell
git clone https://github.com/vigstudio/vigDict.git
cd vigDict
./scripts/init.ps1
cargo build --locked
./target/debug/vigdict.exe serve --host 127.0.0.1 --port 8471
~~~

Mở [http://127.0.0.1:8471](http://127.0.0.1:8471). Script tạo `.env` với khóa ứng dụng và mật khẩu ngẫu nhiên khi chưa có cấu hình. Giữ file này riêng tư.

PostgreSQL dùng cổng `25432`, Redis dùng cổng `26379`, đều chỉ bind trên localhost. Dữ liệu PostgreSQL nằm trong volume `vigdict_pgdata`. Sau khi nhập dữ liệu, các lần mở lại chỉ cần `docker compose up -d --wait` và lệnh chạy ứng dụng ở trên.

Dừng ứng dụng bằng Ctrl+C. Dùng `docker compose stop` để dừng dịch vụ và giữ volume.

### Nhập từ điển

Tải dữ liệu từ [Kaikki/Wiktextract](https://kaikki.org/dictionary/rawdata.html). Trình nhập nhận JSONL hoặc JSONL nén gzip, lọc mục từ tiếng Anh trong bản raw đa ngôn ngữ.

~~~powershell
New-Item -Force -ItemType Directory data
curl.exe -fL --retry 3 -C - -o data/wiktionary.jsonl.gz https://kaikki.org/dictionary/raw-wiktextract-data.jsonl.gz
uv run scripts/import_dictionary.py data/wiktionary.jsonl.gz
~~~

Bản raw có dung lượng lớn. Có thể dùng gói riêng tiếng Anh khi Kaikki cung cấp gói đó trên trang dữ liệu. Trình nhập thay toàn bộ bảng mục từ trong một giao dịch; nếu nhập lỗi, dữ liệu đang dùng được giữ lại.

### Cài phát âm

~~~powershell
uv run scripts/install_recordings.py
uv run scripts/install_tts.py --api-only
~~~

Lệnh đầu tải gói bản thu tiếng Anh được ghi nguồn trong [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Lệnh thứ hai cài Edge TTS, cần mạng khi tạo một bản đọc mới; audio đã tạo được cache trên máy.

Để cài thêm model Kokoro cho fallback offline:

~~~powershell
uv run scripts/install_tts.py
~~~

Kokoro cung cấp các voice offline đã cấu hình cho Mỹ/Anh. Giọng Úc và các voice Edge TTS chưa được cache cần mạng. Mức độ sử dụng offline phụ thuộc vào bản thu, model và audio đã có trên máy.

Có thể nhập thêm bản thu từ archive hoặc tải riêng cho một nhóm từ:

~~~powershell
uv run scripts/import_audio.py --archive data/wiktionary-audios.tar
uv run scripts/import_audio.py --words tomato learn dictionary
~~~

### Nhập bài luyện nghe

~~~powershell
uv run scripts/install_lptd.py
~~~

Trình nhập hỗ trợ 4 sách, 160 bài LPTD với MP3 và transcript từ Compass Publishing. Tài liệu giữ bản quyền của nhà xuất bản; quyền lưu trữ, sử dụng và phân phối phụ thuộc vào điều kiện của nguồn. Dữ liệu tải về được loại khỏi Git.

Trang quản trị dùng `ADMIN_PASSWORD` trong `.env`. Ngữ pháp nằm sẵn tại `public/grammar-lessons.json` và không cần tải thêm.

## Chạy trực tiếp trên Linux

Cài Rustup, C/C++ build tools, uv và Docker Compose, sau đó tạo cấu hình:

~~~bash
cp .env.example .env
openssl rand -base64 32
openssl rand -hex 24
~~~

Điền `APP_KEY` theo dạng `base64:<khóa vừa tạo>`, chọn mật khẩu riêng cho `ADMIN_PASSWORD` và `POSTGRES_PASSWORD`, đồng thời cập nhật mật khẩu tương ứng trong `DATABASE_URL`. Đặt `APP_URL` theo địa chỉ truy cập.

~~~bash
docker compose up -d --wait
cargo build --release --locked
./target/release/vigdict serve --host 127.0.0.1 --port 8471
~~~

Các lệnh `uv run scripts/...` dùng chung với hướng dẫn Windows.

## Ảnh chia sẻ mạng xã hội

Trang chủ dùng thiết kế sách với nền xanh đậm. Trang mục từ dùng thẻ chữ serif, IPA, từ loại, nghĩa ngắn và màu được chọn theo từ. Chữ được raster hóa ở kích thước ảnh thật 2400 × 1260.

| Trang | Endpoint ảnh |
| --- | --- |
| Trang chủ | `/og.png?v=3&page=home` |
| Mục từ | `/og.png?v=3&q=learn` |
| Ngữ pháp | `/og.png?v=3&page=grammar` |
| Luyện nghe | `/og.png?v=3&page=lptd` |

HTML trả metadata trực tiếp từ server để trình thu thập link đọc được. Ảnh mục từ dùng dữ liệu trong database và được cache bằng Redis. Phiên bản URL phân biệt ảnh khi thay thiết kế; nền tảng xã hội có thể giữ cache riêng.

![Mẫu ảnh chia sẻ mục từ learn](public/og/word-preview-v3.png)

Bộ dựng ảnh nằm trong `src/social.rs`. Nguồn ảnh nền, prompt và font được ghi tại [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Triển khai production

`compose.prod.yaml` dành cho Linux, dùng host networking và build ứng dụng Rust thành image. PostgreSQL và Redis chỉ lắng nghe trên localhost. Đặt `APP_ENV=production`, `APP_DEBUG=false`, `APP_URL=https://ten-mien-cua-ban` và các khóa riêng trong `.env`.

~~~bash
docker compose -f compose.prod.yaml up -d --build --wait
~~~

Đặt Nginx hoặc reverse proxy phía trước cổng `8471`, chuyển tiếp `Host` và `X-Forwarded-Proto`, rồi cấu hình HTTPS cho tên miền. Image có runtime Edge TTS; model Kokoro là tùy chọn cài riêng.

Sao lưu PostgreSQL và các thư mục `public/media/`, `storage/`. File `.env` được loại khỏi Git. `docker compose down -v` xóa volume dữ liệu nên không dùng để dừng hệ thống thông thường.

## Cấu trúc dự án

~~~text
src/                      Laravel Rust HTTP, dictionary, media và ảnh OG
public/                   Giao diện, ngữ pháp, font và tài sản thiết kế
scripts/                  Nhập từ điển, bản thu, bài nghe và cài TTS
design/                   Prompt và nguồn gốc tài sản thiết kế
licenses/                 Kiểm kê giấy phép dependency Rust
data/                     Dữ liệu tải về và model, bỏ qua trong Git
storage/                  Cache audio, dữ liệu runtime, bỏ qua trong Git
public/media/             Audio nhập về, bỏ qua trong Git
compose.yaml              PostgreSQL và Redis cho máy phát triển
compose.prod.yaml         Ứng dụng và dịch vụ dữ liệu cho Linux
~~~

## Kiểm tra

~~~bash
cargo check --locked
cargo test --locked
~~~

Kiểm tra Rust bao gồm audio, timestamp, voice, metadata chia sẻ và kết xuất ảnh OG. Khi thay bộ dựng ảnh, kiểm tra thêm ảnh thực tế với tiếng Việt, IPA và từ dài.

Kiểm tra tra cứu 100 từ thông dụng, dạng biến đổi và chính tả trên ứng dụng đang chạy:

~~~bash
uv run scripts/check_dictionary.py
uv run scripts/check_dictionary.py --url https://vigdict.com
uv run --with "psycopg[binary]>=3.2,<4" --with "python-dotenv>=1,<2" -m unittest discover -s tests
~~~

Danh sách nằm tại `tests/dictionary-cases.json`. Đây là kiểm tra hồi quy về dữ liệu và hành vi tra cứu, không phải chứng nhận nội dung đã được biên tập thủ công. Bản dịch gắn trực tiếp với từng nghĩa được giữ lại. Các bản dịch có dấu hiệu ghép nghĩa sau xử lý (`_dis1`), hoặc nằm ở cấp mục từ, chỉ được gắn vào một nghĩa khi ngữ cảnh khớp duy nhất. Các trường hợp còn lại được trình bày riêng theo nhãn ngữ cảnh. [Tài liệu Wiktextract](https://aclanthology.org/2022.lrec-1.140/) giải thích sự khác biệt giữa dữ liệu trích xuất và bước phân giải nghĩa sau xử lý.

Để bổ sung metadata nguồn cho bộ từ kiểm tra trên database hiện có:

~~~bash
uv run scripts/enrich_dictionary.py --snapshot data/english.jsonl.gz
uv run scripts/enrich_dictionary.py --apply data/quality-enrichment.jsonl.gz
~~~

Trình bổ sung chỉ cập nhật mục từ có từ loại và các định nghĩa khớp snapshot. Bản cũ được lưu trong `storage/backups/` trước khi commit giao dịch; đường dẫn audio hiện có được giữ nguyên. Bộ nhập đầy đủ cũng giữ dạng biến đổi, quan hệ dạng gốc, nguồn ví dụ và bản dịch nằm bên trong từng nghĩa.

Giọng tổng hợp hiển thị trạng thái tải riêng cho từng giọng. Audio mới lưu metadata engine/voice bên cạnh WAV. Fallback Kokoro chỉ áp dụng cho Mỹ/Anh; Úc và Ấn Độ cần mạng để tạo audio chưa lưu.

### Nghe trực tuyến từ Oxford

Trong mục từ hoặc cửa sổ tra nhanh của bài nghe, chọn **Anh** hoặc **Mỹ** ở hàng **Oxford**. Khi bạn bấm, trình duyệt yêu cầu trực tiếp bản thu từ Oxford. Oxford sẽ nhận yêu cầu có chứa từ bạn chọn. vigDict không quét trang, chuyển tiếp MP3 qua máy chủ hay lưu bản thu này vào kho âm thanh. Trình duyệt có thể tự quản lý bộ đệm HTTP.

Đường dẫn được tạo theo quy ước tên tệp của Oxford và có thể thay đổi. Trình phát thử bản đọc đầu tiên, có thể khác cách đọc theo từ loại bạn đang xem. Với cụm từ, cách viết đặc biệt hoặc khi âm thanh không khả dụng, dùng **Oxford ↗** để đối chiếu trên trang gốc. Tính năng này cần mạng. Xem [điều kiện của nguồn](THIRD_PARTY_NOTICES.md).

## Giấy phép và ghi nguồn

Mã nguồn và nội dung nguyên gốc của vigDict được phát hành theo [MIT License](LICENSE), Copyright © 2026 VigStudio and contributors.

Định nghĩa Wiktionary dùng CC BY-SA 4.0. Font dùng SIL OFL 1.1. Bản thu Wikimedia có giấy phép theo từng tệp. Tài liệu Compass Publishing, giọng tổng hợp và model áp dụng điều kiện riêng của nguồn.

Xem [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) để biết nguồn của asset, dữ liệu, thư viện và công cụ. Danh sách dependency Rust theo phiên bản khóa nằm tại [licenses/RUST_DEPENDENCIES.md](licenses/RUST_DEPENDENCIES.md).
