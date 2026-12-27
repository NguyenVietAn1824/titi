#!/bin/bash
# Build app từ thư mục app/: KhuyenMaiTikTok.exe cho Windows, file .deb cho Ubuntu
# và KhuyenMaiTikTok-mac.zip (bên trong là KhuyenMaiTikTok.app) cho macOS.
set -euo pipefail
cd "$(dirname "$0")"
GO=${GO:-$(command -v go || echo /usr/local/go/bin/go)}

VERSION=1.3.0
ROOT=$(mktemp -d)
trap 'rm -rf "$ROOT"' EXIT
chmod 755 "$ROOT"
export CGO_ENABLED=0 GOARCH=amd64

(cd app && "$GO" test ./...)
GOOS=windows "$GO" build -C app -trimpath -ldflags "-H windowsgui -s -w" -o ../KhuyenMaiTikTok.exe .

install -d "$ROOT/usr/bin" "$ROOT/usr/share/applications" "$ROOT/DEBIAN"
GOOS=linux "$GO" build -C app -trimpath -ldflags "-s -w" -o "$ROOT/usr/bin/khuyen-mai-tiktok" .
chmod 755 "$ROOT/usr/bin/khuyen-mai-tiktok"
install -Dm644 app/ui/icon.png "$ROOT/usr/share/icons/hicolor/128x128/apps/khuyen-mai-tiktok.png"
cat > "$ROOT/usr/share/applications/vn.khuyenmaitiktok.App.desktop" <<EOD
[Desktop Entry]
Type=Application
Name=Tạo khuyến mãi TikTok
Comment=Tạo khuyến mãi TikTok Shop theo file Excel cho nhiều shop (profile Chrome)
Exec=khuyen-mai-tiktok
Icon=khuyen-mai-tiktok
StartupWMClass=khuyen-mai-tiktok
Categories=Office;
EOD
cat > "$ROOT/DEBIAN/control" <<EOD
Package: khuyen-mai-tiktok
Version: $VERSION
Architecture: amd64
Maintainer: khuyen-mai-tiktok <noreply@example.com>
Depends: zenity, xdg-utils
Description: Tạo khuyến mãi TikTok Shop theo file Excel
 Mỗi dòng Excel: profile Chrome của shop, tên, giờ bắt đầu, giờ kết thúc.
 App tự sao chép khuyến mãi mẫu, điền và đăng; gặp captcha thì chờ người giải.
EOD
chmod 644 "$ROOT/usr/share/applications/vn.khuyenmaitiktok.App.desktop"
dpkg-deb --root-owner-group --build "$ROOT" "khuyen-mai-tiktok_${VERSION}_amd64.deb"

# ---------- macOS: một .app chạy được cả Mac chip Intel lẫn chip Apple ----------
APP="$ROOT/mac/KhuyenMaiTikTok.app"
install -d "$APP/Contents/MacOS" "$APP/Contents/Resources"
for arch in arm64 amd64; do
	GOOS=darwin GOARCH=$arch "$GO" build -C app -trimpath -ldflags "-s -w" -o "$ROOT/mac-$arch" .
done
"$GO" run -C tools/makefat . "$APP/Contents/MacOS/KhuyenMaiTikTok" "$ROOT/mac-arm64" "$ROOT/mac-amd64"
cp app/app.icns "$APP/Contents/Resources/app.icns"
printf 'APPL????' > "$APP/Contents/PkgInfo"
cat > "$APP/Contents/Info.plist" <<EOD
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key><string>KhuyenMaiTikTok</string>
	<key>CFBundleDisplayName</key><string>Tạo khuyến mãi TikTok</string>
	<key>CFBundleIdentifier</key><string>vn.khuyenmaitiktok.app</string>
	<key>CFBundleExecutable</key><string>KhuyenMaiTikTok</string>
	<key>CFBundleIconFile</key><string>app.icns</string>
	<key>CFBundlePackageType</key><string>APPL</string>
	<key>CFBundleShortVersionString</key><string>$VERSION</string>
	<key>CFBundleVersion</key><string>$VERSION</string>
	<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
	<key>LSMinimumSystemVersion</key><string>11.0</string>
	<!-- Cửa sổ app là một cửa sổ Chrome, nên bản thân app không cần icon riêng trên Dock. -->
	<key>LSUIElement</key><true/>
	<key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
EOD
cat > "$ROOT/mac/Doc truoc khi mo.txt" <<'EOD'
CÁCH MỞ APP TRÊN MAC (lần đầu)

App chưa được Apple xác minh (chưa ký bằng tài khoản Apple Developer),
nên lần đầu macOS sẽ chặn. Làm 1 lần như sau:

1. Kéo KhuyenMaiTikTok.app vào thư mục Applications (Ứng dụng).
2. Mở Terminal (Cmd + Space, gõ Terminal), dán dòng sau rồi Enter:

   xattr -cr /Applications/KhuyenMaiTikTok.app

3. Mở app như bình thường.

Lần đầu app mở Chrome của một shop, Mac có thể hỏi mật khẩu cho
"Chrome Safe Storage" (chuỗi khoá). Nhập mật khẩu đăng nhập máy Mac
và bấm "Luôn cho phép" (Always Allow). Máy sẽ không hỏi lại.
Đừng bấm "Từ chối": Chrome sẽ không đọc được đăng nhập của shop.

Nếu vẫn bị chặn: vào System Settings > Privacy & Security, kéo xuống,
bấm "Open Anyway" (Vẫn mở) cạnh dòng nói về KhuyenMaiTikTok.

Cần có: macOS 11 trở lên, đã cài Google Chrome trong thư mục Applications.
EOD
rm -f KhuyenMaiTikTok-mac.zip
(cd "$ROOT/mac" && zip -qry -X "$OLDPWD/KhuyenMaiTikTok-mac.zip" KhuyenMaiTikTok.app "Doc truoc khi mo.txt")
echo "Đã tạo KhuyenMaiTikTok.exe, khuyen-mai-tiktok_${VERSION}_amd64.deb, KhuyenMaiTikTok-mac.zip"
