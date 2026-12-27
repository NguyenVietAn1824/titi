//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"unsafe"
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")

	procMessageBoxW = user32.NewProc("MessageBoxW")
	procCreateMutex = kernel32.NewProc("CreateMutexW")
)

var uiArgs []string

func text(s string) *uint16 {
	p, _ := syscall.UTF16PtrFromString(s)
	return p
}

func alert(message string) {
	m, t := text(message), text(appTitle)
	procMessageBoxW.Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), 0x30)
}

func openFolder(path string) { exec.Command("explorer.exe", path).Start() }

// problem: lý do app không chạy được, rỗng nếu ổn.
func problem() string {
	name := text("KhuyenMaiTikTokApp")
	_, _, err := procCreateMutex.Call(0, 0, uintptr(unsafe.Pointer(name)))
	if err == syscall.ERROR_ALREADY_EXISTS {
		return "App đang mở sẵn rồi."
	}
	return ""
}

func resultDirs() []string {
	var dirs []string
	if exe, err := os.Executable(); err == nil {
		dirs = append(dirs, filepath.Dir(exe))
	}
	if home, err := os.UserHomeDir(); err == nil {
		dirs = append(dirs, home)
	}
	return dirs
}

func appDataDir() string { return filepath.Join(os.Getenv("LOCALAPPDATA"), "KhuyenMaiTikTok") }

func chromeDataDir() string {
	return filepath.Join(os.Getenv("LOCALAPPDATA"), "Google", "Chrome", "User Data")
}

func chromeExe() string {
	for _, base := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("LOCALAPPDATA")} {
		path := filepath.Join(base, "Google", "Chrome", "Application", "chrome.exe")
		if _, err := os.Stat(path); base != "" && err == nil {
			return path
		}
	}
	return ""
}

// askToClose nhờ Chrome tự đóng cửa sổ (không ép tắt), để kịp lưu đăng nhập.
func askToClose(p *os.Process) {
	c := exec.Command("taskkill", "/PID", strconv.Itoa(p.Pid))
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	c.Run()
}
