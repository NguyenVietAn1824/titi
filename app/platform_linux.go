//go:build linux

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

// Giao diện mang tên riêng để thanh dock hiện đúng icon của app.
var uiArgs = []string{"--class=khuyen-mai-tiktok"}

func alert(message string) {
	os.Stderr.WriteString(message + "\n")
	exec.Command("zenity", "--warning", "--no-markup", "--width=380", "--title="+appTitle, "--text="+message).Run()
}

func openFolder(path string) {
	if command := exec.Command("xdg-open", path); command.Start() == nil {
		go command.Wait()
	}
}

var lockFile *os.File // giữ mở suốt lúc app chạy

// problem: lý do app không chạy được, rỗng nếu ổn.
func problem() string {
	dir := os.Getenv("XDG_RUNTIME_DIR")
	if dir == "" {
		dir = os.TempDir()
	}
	var err error
	lockFile, err = os.OpenFile(filepath.Join(dir, "khuyen-mai-tiktok.lock"), os.O_CREATE|os.O_RDWR|syscall.O_CLOEXEC, 0o600)
	if err == nil && syscall.Flock(int(lockFile.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		return "App đang mở sẵn rồi."
	}
	return ""
}

func resultDirs() []string {
	home, _ := os.UserHomeDir()
	return []string{home}
}

func appDataDir() string {
	if dir := os.Getenv("XDG_DATA_HOME"); dir != "" {
		return filepath.Join(dir, "khuyen-mai-tiktok")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".local", "share", "khuyen-mai-tiktok")
}

func chromeDataDir() string {
	config, _ := os.UserConfigDir()
	return filepath.Join(config, "google-chrome")
}

func chromeExe() string {
	for _, name := range []string{"google-chrome", "google-chrome-stable"} {
		if path, err := exec.LookPath(name); err == nil {
			return path
		}
	}
	return ""
}

// askToClose nhờ Chrome tự tắt (như bấm nút đóng), để kịp lưu đăng nhập.
func askToClose(p *os.Process) { p.Signal(syscall.SIGTERM) }
