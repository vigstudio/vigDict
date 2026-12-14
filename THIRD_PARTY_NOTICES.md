# Nguồn và giấy phép

Mã nguồn, giao diện và nội dung ngữ pháp do dự án soạn được phát hành theo [MIT](LICENSE), với thông báo bản quyền của VigStudio và các tác giả đóng góp. Các thành phần bên dưới sử dụng giấy phép hoặc điều khoản của chủ sở hữu tương ứng.

## Ảnh, font và giao diện

| Thành phần | Nguồn và quá trình tạo | Giấy phép hoặc thông báo |
| --- | --- | --- |
| Ảnh nền sách trong OG trang chủ | Tạo riêng cho vigDict bằng OpenAI ImageGen ngày 10/12/2026. Bản gốc trong `public/og/brand-art-v3.png`, prompt trong [design/og-art-v3.txt](design/og-art-v3.txt). Chữ được ghép bằng bộ dựng ảnh Rust. | Asset nguyên gốc của dự án, phát hành cùng mã nguồn theo MIT. |
| Mẫu ảnh OG trang chủ | `public/og/home-preview-v3.png`, dựng từ ảnh nền và bộ chữ của dự án. | MIT. |
| Mẫu ảnh OG mục từ | `public/og/word-preview-v3.png`, dựng từ mục [learn trên Wiktionary](https://en.wiktionary.org/wiki/learn#English). | Nội dung mục từ theo CC BY-SA 4.0. Bản mẫu có ghi nguồn ngay trong ảnh. |
| Noto Sans Regular và Bold | [Noto Fonts](https://github.com/notofonts/noto-fonts/tree/main/hinted/ttf/NotoSans). Bản WOFF2 chuyển định dạng từ TTF bằng FontTools/Brotli. | SIL Open Font License 1.1, lưu tại [public/fonts/OFL.txt](public/fonts/OFL.txt). Thông tin bản quyền gốc được giữ trong các tệp font. |
| Noto Serif Regular | [Noto Fonts](https://github.com/notofonts/noto-fonts/tree/main/hinted/ttf/NotoSerif). Dùng để dựng chữ lớn trong thẻ từ. Bản [NotoSerif-VI.woff2](public/fonts/NotoSerif-VI.woff2) cho tiêu đề giao diện được rút gọn từ tệp TTF của dự án bằng FontTools/Brotli, gồm chữ Latin và dấu tiếng Việt. | SIL Open Font License 1.1, lưu tại [public/fonts/NotoSerif-OFL.txt](public/fonts/NotoSerif-OFL.txt). |
| Logo chữ, favicon, biểu tượng điều hướng và cờ | Dựng bằng chữ và hình học trong mã nguồn vigDict. | MIT. |
| Ví dụ, giải thích và câu hỏi ngữ pháp | Soạn riêng trong `public/grammar-lessons.json`. Từng bài có đường dẫn đọc thêm đến British Council. | MIT cho nội dung do dự án soạn. Các trang tham khảo sử dụng điều khoản của nhà xuất bản. |

## Dữ liệu học và audio nhập thêm

Bản thu Oxford được liên kết trực tiếp theo yêu cầu từ trình duyệt. Các tệp này thuộc nguồn bên ngoài, không được đóng gói trong dự án và không thuộc phạm vi MIT của vigDict. Xem [thông báo pháp lý](https://www.oxfordlearnersdictionaries.com/legal-notice.html) và [điều kiện sử dụng](https://www.oxfordlearnersdictionaries.com/terms-and-conditions) của Oxford University Press khi triển khai.

| Thành phần | Nguồn | Điều kiện sử dụng |
| --- | --- | --- |
| Định nghĩa, IPA, ví dụ và bản dịch | [Wiktionary](https://en.wiktionary.org/) thông qua [Kaikki/Wiktextract](https://kaikki.org/dictionary/rawdata.html). Các mục từ giữ liên kết đến trang nguồn. | Văn bản mục từ dùng theo CC BY-SA 4.0, ghi nguồn và giữ điều kiện chia sẻ tương tự khi áp dụng. Xem [Wiktionary Copyrights](https://en.wiktionary.org/wiki/Wiktionary:Copyrights). |
| Bản thu phát âm người thật | Wikimedia Commons. Gói nhập tiếng Anh tại [Reza2kn/wiktionary-ipa-audio-en](https://huggingface.co/datasets/Reza2kn/wiktionary-ipa-audio-en), revision `6fddef704d13100a74e908872e339ea22a8aaaa6`. | Mỗi bản thu có tác giả và giấy phép riêng. Giao diện liên kết tới trang tệp Commons. Xem [hướng dẫn tái sử dụng](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia). |
| MP3, transcript và đáp án LPTD | Compass Publishing. Script cài đặt trỏ đến các tài nguyên của nhà xuất bản tại `i.wjcompass.com` và `contents.compasspub.com`. | Bản quyền thuộc Compass Publishing và các chủ thể liên quan. Việc sử dụng, lưu trữ và phát hành tài liệu áp dụng theo quyền được nhà xuất bản cấp. |
| Giọng Microsoft Neural qua Edge TTS | Dịch vụ Microsoft, được gọi thông qua thư viện [edge-tts](https://github.com/rany2/edge-tts). | Thư viện và dịch vụ có điều kiện riêng. Giấy phép của thư viện áp dụng cho mã thư viện. Quyền dùng dịch vụ, giọng và audio cần theo điều khoản Microsoft liên quan. |
| Model và voice Kokoro-82M | [hexgrad/Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), bản ONNX tải từ [kokoro-onnx model-files-v1.0](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0). | Model card công bố Apache-2.0. Giữ model card và thông báo của bản tải cụ thể khi phân phối model hoặc voice. |

Dữ liệu tải về, model, audio nhập thêm và cache nằm trong `data/`, `storage/`, `public/media/` và được loại khỏi Git. MIT của dự án cấp quyền đối với phần do dự án phát hành. Quyền sử dụng những dữ liệu và dịch vụ ở bảng này được xác định theo nguồn gốc tương ứng.

## Thư viện Rust trực tiếp

Các phiên bản được khóa trong [Cargo.lock](Cargo.lock). Bảng đầy đủ gồm cả dependency gián tiếp và theo nền tảng được lưu tại [licenses/RUST_DEPENDENCIES.md](licenses/RUST_DEPENDENCIES.md).

| Thư viện | Vai trò | Giấy phép khai báo | Nguồn |
| --- | --- | --- | --- |
| laravel-rust 0.3.0 | Framework Laravel Rust, HTTP, database, cache và task | MIT | [laravel/rust-framework](https://github.com/laravel/rust-framework) |
| serde 1.0.230 | Serialize/deserialize dữ liệu | MIT OR Apache-2.0 | [serde-rs/serde](https://github.com/serde-rs/serde) |
| serde_json 1.0.157 | JSON | MIT OR Apache-2.0 | [serde-rs/json](https://github.com/serde-rs/json) |
| ab_glyph 0.2.32 | Raster hóa chữ trong ảnh OG | Apache-2.0 | [alexheretic/ab-glyph](https://github.com/alexheretic/ab-glyph) |
| image 0.25.10 | Đọc ảnh nền và xuất PNG | MIT OR Apache-2.0 | [image-rs/image](https://github.com/image-rs/image) |
| url 2.5.9 | Mã hóa URL và query chia sẻ | MIT OR Apache-2.0 | [servo/rust-url](https://github.com/servo/rust-url) |

Laravel Rust sử dụng Axum và Tokio. Những thành phần này được ghi riêng cùng các dependency khác trong bảng kiểm kê Rust.

## Thư viện Python và runtime

Các khoảng phiên bản nằm trong phần khai báo PEP 723 của từng script, `scripts/install_tts.py` và Dockerfile. Các giấy phép dưới đây thuộc thư viện upstream. Wheel nhị phân có thể kèm thêm thông báo của thư viện C hoặc runtime được đóng gói.

| Thành phần | Vai trò | Giấy phép hoặc thông báo | Nguồn |
| --- | --- | --- | --- |
| edge-tts | Microsoft Neural TTS | LGPL-3.0-only AND MIT theo metadata upstream | [Repository](https://github.com/rany2/edge-tts) |
| kokoro-onnx | Chạy Kokoro với ONNX Runtime | MIT. ONNX Runtime có thông báo riêng. | [Repository](https://github.com/thewh1teagle/kokoro-onnx) |
| espeakng-loader | Nạp thư viện phát âm eSpeak NG | Loader MIT. eSpeak NG sử dụng GPL-3.0. | [Loader](https://github.com/thewh1teagle/espeakng-loader), [eSpeak NG](https://github.com/espeak-ng/espeak-ng) |
| NumPy | Xử lý tín hiệu audio | BSD-3-Clause và thông báo dependency đi kèm bản phân phối | [numpy/numpy](https://github.com/numpy/numpy) |
| SoundFile / libsndfile | Đọc và ghi audio | SoundFile BSD-3-Clause. libsndfile dùng LGPL-2.1-or-later. | [python-soundfile](https://github.com/bastibe/python-soundfile), [libsndfile](https://github.com/libsndfile/libsndfile) |
| psycopg / psycopg-binary | Nhập dữ liệu vào PostgreSQL | LGPL-3.0. Các thư viện nhị phân đi kèm giữ giấy phép riêng. | [psycopg/psycopg](https://github.com/psycopg/psycopg) |
| python-dotenv | Đọc cấu hình môi trường | BSD-3-Clause | [Repository](https://github.com/theskumar/python-dotenv) |
| pypdf | Đọc transcript dạng PDF | BSD-3-Clause | [py-pdf/pypdf](https://github.com/py-pdf/pypdf) |
| hf-xet | Tải gói bản thu từ Hugging Face | Apache-2.0 | [huggingface/xet-core](https://github.com/huggingface/xet-core) |

## Dịch vụ và công cụ

| Thành phần | Vai trò | Nguồn giấy phép |
| --- | --- | --- |
| PostgreSQL 19 | Lưu mục từ và bài nghe | [PostgreSQL License](https://www.postgresql.org/about/licence/) |
| Redis 8.12 | Cache mục từ và ảnh OG | [Redis licensing](https://redis.io/legal/licenses/), lựa chọn RSALv2, SSPLv1 hoặc AGPLv3 cho Redis 8+ |
| Rust / Cargo | Build và quản lý dependency | [Rust licenses](https://github.com/rust-lang/rust#license) |
| uv | Cài môi trường và chạy script Python | [astral-sh/uv](https://github.com/astral-sh/uv), MIT OR Apache-2.0 |
| Python | Runtime cho công cụ nhập dữ liệu và TTS | [Python licensing](https://docs.python.org/3/license.html) |
| Debian và các gói trong Docker image | Môi trường build/runtime | Giữ thông báo của từng gói hệ điều hành, được đóng gói theo thông tin của Debian và upstream. |
| FontTools / Brotli | Chuyển font TTF sang WOFF2 trong bước chuẩn bị asset | [FontTools](https://github.com/fonttools/fonttools), MIT. [Brotli](https://github.com/google/brotli), MIT. |

Tên sản phẩm, nhãn hiệu và tài nguyên của bên thứ ba thuộc các chủ sở hữu tương ứng.
