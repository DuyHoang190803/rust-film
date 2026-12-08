# Phát hành VSMOV Desktop

VSMOV kiểm tra bản mới khi mở app. Người dùng chọn **Cập nhật** để tải và cài bản mới hoặc **Để sau** để tiếp tục sử dụng.

## Tạo bộ cài Windows

1. Trên máy build Windows x64, tăng cùng một số phiên bản trong `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` và `package.json`. Chạy `npm.cmd install --package-lock-only` để cập nhật lockfile npm.
2. Chạy lệnh sau từ thư mục dự án. Script dùng khóa ký ở `%LOCALAPPDATA%\VSMOV\Signing\updater.key` hoặc khóa được cấu hình qua `TAURI_SIGNING_PRIVATE_KEY`. Với khóa có mật khẩu, đặt `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` trong phiên build.

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1
   ```

3. Tạo GitHub Release với tag `v<phiên-bản>`, ví dụ `v0.1.1`, và tải lên ba tệp trong `src-tauri/target/release/bundle/nsis`: `VSMOV_<phiên-bản>_x64-setup.exe`, tệp `.exe.sig` tương ứng và `latest.json`. Xuất bản release ổn định khi cả ba tệp đã tải lên.

Sao lưu khóa ký riêng ở nơi an toàn ngoài Git. Các bản đã cài dùng khóa công khai trong app để xác minh bản cập nhật, nên những lần phát hành sau cần dùng lại cùng khóa ký riêng.

## Kiểm tra nâng cấp

Người dùng bản `0.1.0` cài `0.1.1` bằng bộ cài một lần. Để thử updater, cài `0.1.1` trên Windows x64, phát hành `0.1.2`, rồi mở lại app và chọn **Cập nhật**. Kiểm tra app tự mở lại, hiển thị phiên bản mới và vẫn giữ lịch sử xem, mục yêu thích và cài đặt.
