# App tạo khuyến mãi TikTok Shop (nhiều shop)

Mỗi shop là một profile Chrome đã đăng nhập TikTok Shop. App đọc file Excel, gom các dòng cùng shop lại (shop nào xuất hiện trước trong file thì làm trước), rồi làm hết shop này mới sang shop khác:

1. Mở Chrome của shop đó. Nếu Chrome của shop đã được app mở từ lượt chạy trước thì dùng lại cửa sổ đó, không mở thêm.
2. Đọc danh sách khuyến mãi của shop.
3. Với mỗi dòng trong Excel, làm giống như trong video: **Sao chép** khuyến mãi mẫu → điền **Tên**, **Bắt đầu**, **Kết thúc** → bấm **Đồng ý và đăng** (TikTok cảnh báo giảm giá quá mức thì bấm **Tiếp tục đăng**) → kiểm tra lại trong danh sách.
4. Chuyển sang shop tiếp theo. Chrome của shop vừa làm vẫn để mở để lần chạy sau dùng lại. Muốn đóng thì bấm **Đóng Chrome các shop** ở trang Shop. Tắt app thì các Chrome này cũng tắt theo.

## Cài đặt

- **Windows:** chép `KhuyenMaiTikTok.exe` vào máy rồi bấm đúp để mở. Không cần cài gì thêm, chỉ cần có Google Chrome.
- **Ubuntu:** chạy `sudo apt install ./khuyen-mai-tiktok_1.3.0_amd64.deb`, rồi mở **Tạo khuyến mãi TikTok** trong danh sách ứng dụng.
- **macOS (11 trở lên, chip Intel hoặc chip Apple):** giải nén `KhuyenMaiTikTok-mac.zip`, kéo `KhuyenMaiTikTok.app` vào thư mục **Applications**. Chrome phải được cài trong Applications.
  App chưa được Apple xác minh, nên lần đầu cần mở khoá 1 lần: mở **Terminal**, chạy
  `xattr -cr /Applications/KhuyenMaiTikTok.app`, rồi mở app như thường. Nếu vẫn bị chặn, vào **System Settings → Privacy & Security**, bấm **Open Anyway**.
  Cửa sổ app là một cửa sổ Chrome, nên trên Dock bạn sẽ thấy thêm một biểu tượng Chrome. Đóng cửa sổ app là app tự tắt hẳn.
  Lần đầu app mở Chrome của shop, Mac có thể hỏi **mật khẩu cho "Chrome Safe Storage"** (chuỗi khoá): nhập mật khẩu máy Mac, bấm **Luôn cho phép**. Đừng bấm Từ chối, vì Chrome sẽ không đọc được đăng nhập và shop hiện như chưa đăng nhập. App cũng hiện dòng nhắc này lúc đang mở shop.

## File Excel

| Profile          | Tên khuyến mãi | Bắt đầu          | Kết thúc         | Khuyến mãi mẫu | Mẫu (pattern) |
|------------------|----------------|------------------|------------------|----------------|---------------|
| shop-a@gmail.com | Live tối 17/12 | 17/12/2029 21:00 | 17/12/2029 21:10 |                |               |
| shop-a@gmail.com | 22:30 - 1712   | 17/12/2029 22:30 | 17/12/2029 22:40 |                | 22:30         |
| shop-b@gmail.com | Live tối 17/12 | 17/12/2029 21:00 | 17/12/2029 21:10 | Thắng 30100    |               |

- **Profile:** ghi Gmail của profile Chrome (hoặc phần trước @, hoặc tên profile). Nếu file không có cột này, chọn profile trong app. Khi 2 profile trùng tên, hãy ghi Gmail.
- **Bắt đầu / Kết thúc:** giờ Việt Nam (GMT+7). Ô có thể là ô ngày giờ của Excel, hoặc chữ như `17/12/2029 21:00`. Khuyến mãi phải dài ít nhất 10 phút và không quá 365 ngày.
- **Khuyến mãi mẫu:** tên hoặc ID của khuyến mãi để sao chép sản phẩm và giá. Để trống thì app dùng khuyến mãi "Giảm giá sản phẩm" mới nhất của shop, giống như bấm Sao chép ở dòng trên cùng trong video. Nếu ghi ID, hãy định dạng ô là **Text**, nếu không Excel sẽ làm tròn ID và ID sẽ sai.
- **Mẫu (pattern):** một đoạn chữ có trong tên khuyến mãi. App tìm khuyến mãi "Giảm giá sản phẩm" **tạo gần nhất** có tên chứa đoạn chữ đó rồi sao chép. Không phân biệt hoa thường, có dấu hay không dấu. Dùng `*` thay cho đoạn chữ bất kỳ, ví dụ `Live*2112`. App tìm trong tối đa 300 khuyến mãi gần nhất của shop. Không thấy thì dòng đó báo lỗi, các dòng khác vẫn chạy.
- Thứ tự ưu tiên khi chọn mẫu: **Khuyến mãi mẫu** (nếu có ghi), rồi **Mẫu (pattern)**, cuối cùng là khuyến mãi mới nhất.
- Nhiều dòng cùng một shop có thể nằm rải rác trong file. App tự gom lại theo shop, cột **Dòng** trong app vẫn là số dòng trong Excel.
- Sửa file Excel xong, bấm **Đổi file** và chọn lại đúng file đó (cùng tên cũng được), app đọc lại từ đầu. Những dòng đã **tạo thật** ở lượt trước (cùng shop, tên, giờ) được giữ nguyên kết quả, không bị tạo lại.
- Bấm **Tải file mẫu** trong app để có file đúng mẫu. App sẽ hỏi bạn lưu file vào đâu.

## Đăng nhập của từng shop

Chrome không cho app điều khiển thẳng profile bạn đang dùng hằng ngày. Vì vậy, khi chạy, app chép phần đăng nhập (cookie) của profile đó sang thư mục riêng của app. App không chép mật khẩu đã lưu hay lịch sử duyệt web.

Trong Chrome do app mở, đăng nhập **tài khoản Google của Chrome** (đồng bộ, ảnh đại diện) được tắt. Nếu không tắt, Chrome sẽ đòi "Xác minh đó là bạn", vì bản sao không có chìa khoá tài khoản Google. Đăng nhập TikTok Shop không bị ảnh hưởng. Chrome bạn dùng hằng ngày vẫn giữ nguyên.

- Nếu profile đó đã đăng nhập TikTok Shop trong Chrome, app dùng được luôn.
- Nếu chưa đăng nhập, hoặc đăng nhập đã hết hạn, app sẽ chờ. Bạn đăng nhập ngay trong cửa sổ Chrome mà app vừa mở (có OTP thì nhập OTP). Chỉ cần làm 1 lần, lần sau app tự nhớ.
- **Windows:** lần đầu chạy một shop, hãy tắt hẳn Chrome (kể cả biểu tượng dưới khay đồng hồ). Chrome trên Windows khóa file cookie khi đang mở, nên app không chép được.

Thư mục riêng của app:
- Windows: `%LOCALAPPDATA%\KhuyenMaiTikTok`
- Ubuntu: `~/.local/share/khuyen-mai-tiktok`
- macOS: `~/Library/Application Support/KhuyenMaiTikTok`

Thư mục này chứa đăng nhập của các shop. Đừng gửi nó cho người khác.

## Chế độ thử (đang bật sẵn)

Ở mục **Chế độ**, chọn **Thử (năm 2029)** thì app chỉ chạy những khuyến mãi có ngày trong **năm 2029**, để không tạo nhầm khuyến mãi thật. Khi dùng thật thì chọn **Thật**. Lúc đó nút bấm chuyển sang màu đỏ, và app sẽ hỏi lại trước khi đăng.

Ở mục **Khi chạy**, chọn **Chỉ điền thử** nếu muốn xem app điền có đúng không trước khi đăng thật.

## Captcha

App **không tự giải hay vượt captcha**. Tự giải captcha là vi phạm điều khoản của TikTok và dễ làm shop bị khóa.

Khi captcha hiện ra, app sẽ dừng lại, đưa cửa sổ của shop lên trước và báo cho bạn. Bạn tự giải, xong là app chạy tiếp.

App mở thẳng trang sao chép khuyến mãi bằng link, không bấm qua menu Marketing → Khuyến mãi. Vì vậy captcha sẽ ít hiện hơn so với làm tay.

## Kết quả

Sau mỗi dòng, app tự lưu file `ket-qua-khuyen-mai-….csv`, mở được bằng Excel. File có ID của từng khuyến mãi mới và nhật ký từng bước.
- Windows: file nằm cạnh file .exe.
- Ubuntu và macOS: file nằm trong thư mục `~/ket-qua-khuyen-mai`.

Nếu một dòng báo **"Chưa rõ"**, nghĩa là app đã bấm đăng nhưng không thấy TikTok xác nhận. Hãy xem trên TikTok trước, đừng chạy lại dòng đó kẻo bị trùng.

## Build lại

Chạy `./build.sh` (cần Go). Lệnh này chạy test rồi tạo cả 3 bản: `KhuyenMaiTikTok.exe`, `khuyen-mai-tiktok_<phiên bản>_amd64.deb` và `KhuyenMaiTikTok-mac.zip`.
