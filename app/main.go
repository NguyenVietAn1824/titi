package main

import (
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const appTitle = "Tạo khuyến mãi TikTok"

func main() {
	if p := problem(); p != "" {
		alert(p)
		return
	}
	if chromeExe() == "" {
		alert("Máy này chưa cài Google Chrome. Hãy cài Chrome rồi mở lại app.")
		return
	}
	if err := run(); err != nil {
		alert("App gặp lỗi: " + err.Error())
	}
}

func run() error {
	listener, err := net.Listen("tcp", "127.0.0.1:0") // chỉ mở trong máy
	if err != nil {
		return err
	}
	address := listener.Addr().String()
	dirs := resultDirs()
	for i := range dirs {
		dirs[i] = filepath.Join(dirs[i], "ket-qua-khuyen-mai")
	}
	s := &server{
		token: newToken(), address: address, chromeDir: chromeDataDir(), dataDir: appDataDir(),
		resultDirs: dirs, openFolder: openFolder, closer: &closer{wait: 4 * time.Second},
	}
	s.shops = newShops(s.chromeDir, s.dataDir, chromeExe())
	s.shops.origin = "http://" + address
	go http.Serve(listener, s.handler())

	// Giao diện chạy bằng một Chrome tách riêng, không đụng tới các profile của người dùng.
	profile, err := os.MkdirTemp("", "KhuyenMaiTikTok-")
	if err != nil {
		return err
	}
	// Tải file (như file mẫu) thì hỏi nơi lưu, thay vì lặng lẽ bỏ vào thư mục Tải xuống.
	os.MkdirAll(filepath.Join(profile, "Default"), 0o700)
	os.WriteFile(filepath.Join(profile, "Default", "Preferences"), []byte(`{"download":{"prompt_for_download":true}}`), 0o600)
	args := append([]string{"--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check",
		"--window-size=1400,880", "--app=http://" + address + "/?t=" + s.token}, uiArgs...)
	args = append(args, keepRunning...)
	args = append(args, strings.Fields(os.Getenv("KHUYENMAI_UI_FLAGS"))...) // chỉ dùng khi kiểm thử
	ui := exec.Command(chromeExe(), args...)
	if err = ui.Start(); err == nil {
		// Bị yêu cầu tắt (Ctrl+C, tắt máy…): đóng cửa sổ giao diện để dọn dẹp như bình thường.
		quit := make(chan os.Signal, 1)
		signal.Notify(quit, os.Interrupt, syscall.SIGTERM)
		asked := make(chan bool, 1)
		stop := func() {
			select {
			case asked <- true:
			default:
			}
			askToClose(ui.Process)
		}
		s.closer.setDone(stop) // đóng cửa sổ (trên Mac Chrome không tự tắt)
		go func() { <-quit; stop() }()
		err = ui.Wait() // chạy tới khi đóng cửa sổ
		signal.Stop(quit)
		if len(asked) > 0 {
			err = nil // tự tắt theo yêu cầu, không phải lỗi
		}
	}
	s.shops.closeAll()
	for i := 0; i < 10 && os.RemoveAll(profile) != nil; i++ {
		time.Sleep(300 * time.Millisecond)
	}
	return err
}
