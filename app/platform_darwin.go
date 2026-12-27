//go:build darwin

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

var uiArgs []string

// alert hiện hộp thoại của macOS. Lời nhắn đi qua tham số nên không cần thoát dấu ngoặc.
func alert(message string) {
	os.Stderr.WriteString(message + "\n")
	exec.Command("osascript",
		"-e", "on run argv",
		"-e", `display dialog (item 1 of argv) with title (item 2 of argv) buttons {"OK"} default button "OK" with icon caution`,
		"-e", "end run", message, appTitle).Run()
}

func openFolder(path string) {
	if command := exec.Command("open", path); command.Start() == nil {
		go command.Wait()
	}
}

var lockFile *os.File // giữ mở suốt lúc app chạy

// problem: lý do app không chạy được, rỗng nếu ổn.
func problem() string {
	var err error
	lockFile, err = os.OpenFile(filepath.Join(os.TempDir(), "khuyen-mai-tiktok.lock"), os.O_CREATE|os.O_RDWR|syscall.O_CLOEXEC, 0o600)
	if err == nil && syscall.Flock(int(lockFile.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		return "App đang mở sẵn rồi."
	}
	return ""
}

func resultDirs() []string {
	home, _ := os.UserHomeDir()
	return []string{home}
}

// appDataDir: ~/Library/Application Support/KhuyenMaiTikTok
func appDataDir() string {
	config, _ := os.UserConfigDir()
	return filepath.Join(config, "KhuyenMaiTikTok")
}

// chromeDataDir: ~/Library/Application Support/Google/Chrome
func chromeDataDir() string {
	config, _ := os.UserConfigDir()
	return filepath.Join(config, "Google", "Chrome")
}

func chromeExe() string {
	const inApp = "Google Chrome.app/Contents/MacOS/Google Chrome"
	home, _ := os.UserHomeDir()
	for _, path := range []string{filepath.Join("/Applications", inApp), filepath.Join(home, "Applications", inApp)} {
		if _, err := os.Stat(path); err == nil {
			return path
		}
	}
	return ""
}

// askToClose nhờ Chrome tự tắt (như bấm Cmd+Q), để kịp lưu đăng nhập.
func askToClose(p *os.Process) { p.Signal(syscall.SIGTERM) }
