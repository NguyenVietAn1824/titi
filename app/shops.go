package main

// Mở Chrome cho từng shop. Chrome không cho điều khiển thư mục dữ liệu mặc định, nên app chép phần
// đăng nhập (cookie) của profile sang thư mục riêng của app rồi mở Chrome từ bản chép đó.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Những gì cần để giữ đăng nhập. Không chép mật khẩu đã lưu, lịch sử hay bộ nhớ đệm.
// Cửa sổ bị che hay nằm dưới vẫn phải chạy đủ nhanh (Chrome mặc định làm chậm trang bị che khuất).
var keepRunning = []string{"--disable-background-timer-throttling", "--disable-renderer-backgrounding",
	"--disable-backgrounding-occluded-windows", "--disable-features=IntensiveWakeUpThrottling,CalculateNativeWinOcclusion,Translate"}

var profileItems = []string{"Network", "Cookies", "Cookies-journal", "Local Storage", "Preferences", "Secure Preferences"}

type shops struct {
	chromeDir string // thư mục dữ liệu Chrome thật của người dùng
	dataDir   string // thư mục của app, chứa các bản chép
	exe       string
	origin    string // địa chỉ giao diện app, được phép điều khiển Chrome
	start     func(*exec.Cmd) error

	mu      sync.Mutex
	running map[string]*shopChrome
}

type shopChrome struct {
	cmd    *exec.Cmd
	exited chan struct{}
}

func (c *shopChrome) done() bool {
	select {
	case <-c.exited:
		return true
	default:
		return false
	}
}

// live trả về các profile đang có Chrome của app mở, theo thứ tự tên.
func (s *shops) live() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := []string{}
	for folder, c := range s.running {
		if c.done() {
			delete(s.running, folder)
			continue
		}
		list = append(list, folder)
	}
	sort.Strings(list)
	return list
}

func newShops(chromeDir, dataDir, exe string) *shops {
	return &shops{chromeDir: chromeDir, dataDir: dataDir, exe: exe, running: map[string]*shopChrome{},
		start: func(c *exec.Cmd) error { return c.Start() }}
}

var unsafeName = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

func (s *shops) dir(folder string) string {
	return filepath.Join(s.dataDir, "chrome", unsafeName.ReplaceAllString(folder, "_"))
}

func cookieTime(profileDir string) time.Time {
	var newest time.Time
	for _, name := range []string{filepath.Join("Network", "Cookies"), "Cookies"} {
		if info, err := os.Stat(filepath.Join(profileDir, name)); err == nil && info.ModTime().After(newest) {
			newest = info.ModTime()
		}
	}
	return newest
}

// importLogin chép đăng nhập mới nhất của profile sang bản của app. Trả về một câu để ghi nhật ký.
func (s *shops) importLogin(folder string) (string, error) {
	src, dst := filepath.Join(s.chromeDir, folder), s.dir(folder)
	stampFile := filepath.Join(dst, "da-chep.txt")
	_, err := os.Stat(filepath.Join(dst, folder))
	hasCopy := err == nil
	srcTime := cookieTime(src)
	if hasCopy {
		if data, err := os.ReadFile(stampFile); err == nil {
			if t, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(string(data))); err == nil && !srcTime.After(t) {
				return "Dùng đăng nhập đã chép lần trước (profile chưa đổi)", nil
			}
		}
	}

	staging := filepath.Join(s.dataDir, "chrome", ".dang-chep")
	os.RemoveAll(staging)
	defer os.RemoveAll(staging)
	copyAll := func() error {
		if err := copyPath(filepath.Join(s.chromeDir, "Local State"), filepath.Join(staging, "Local State")); err != nil {
			return err
		}
		for _, item := range profileItems {
			from := filepath.Join(src, item)
			if _, err := os.Stat(from); err != nil {
				continue
			}
			if err := copyPath(from, filepath.Join(staging, folder, item)); err != nil {
				return err
			}
		}
		return nil
	}
	if err := copyAll(); err != nil {
		if hasCopy {
			return "Chưa chép lại được đăng nhập mới (Chrome đang mở?), dùng bản chép lần trước", nil
		}
		return "", fmt.Errorf("không chép được đăng nhập của profile này (%v). Hãy tắt hẳn Chrome rồi bấm chạy lại", err)
	}

	// Chép xong hết mới thay bản cũ, để lỗi giữa chừng không làm hỏng bản đang dùng được.
	os.MkdirAll(filepath.Join(dst, folder), 0o700)
	os.Remove(filepath.Join(dst, "Local State"))
	if err := os.Rename(filepath.Join(staging, "Local State"), filepath.Join(dst, "Local State")); err != nil {
		return "", err
	}
	for _, item := range profileItems {
		from := filepath.Join(staging, folder, item)
		if _, err := os.Stat(from); err != nil {
			continue
		}
		to := filepath.Join(dst, folder, item)
		os.RemoveAll(to)
		if err := os.Rename(from, to); err != nil {
			return "", err
		}
	}
	os.WriteFile(stampFile, []byte(srcTime.Format(time.RFC3339Nano)), 0o600)
	if hasCopy {
		return "Đã chép lại đăng nhập mới nhất từ Chrome", nil
	}
	return "Đã chép đăng nhập từ Chrome sang cửa sổ của app", nil
}

func copyPath(from, to string) error {
	info, err := os.Stat(from)
	if err != nil {
		return err
	}
	if info.IsDir() {
		entries, err := os.ReadDir(from)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(to, 0o700); err != nil {
			return err
		}
		for _, e := range entries {
			if e.Type()&os.ModeSymlink != 0 {
				continue
			}
			if err := copyPath(filepath.Join(from, e.Name()), filepath.Join(to, e.Name())); err != nil {
				return err
			}
		}
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o700); err != nil {
		return err
	}
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(to, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

type opened struct {
	Page string `json:"page"` // địa chỉ WebSocket để điều khiển tab
	Note string `json:"note"`
}

var client = &http.Client{Timeout: 3 * time.Second}

func getJSON(url string, into any) error {
	res, err := client.Get(url)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	return json.NewDecoder(res.Body).Decode(into)
}

func activePort(dir string) int {
	data, err := os.ReadFile(filepath.Join(dir, "DevToolsActivePort"))
	if err != nil {
		return 0
	}
	port, _ := strconv.Atoi(strings.TrimSpace(strings.SplitN(string(data), "\n", 2)[0]))
	return port
}

// pageTarget tìm tab thường đầu tiên của Chrome đang mở ở cổng port.
func pageTarget(port int) (string, error) {
	var targets []struct {
		Type string `json:"type"`
		URL  string `json:"url"`
		WS   string `json:"webSocketDebuggerUrl"`
	}
	if err := getJSON(fmt.Sprintf("http://127.0.0.1:%d/json/list", port), &targets); err != nil {
		return "", err
	}
	for _, t := range targets {
		if t.Type == "page" && t.WS != "" && !strings.HasPrefix(t.URL, "chrome-extension:") && !strings.HasPrefix(t.URL, "devtools:") {
			return t.WS, nil
		}
	}
	// Không còn tab nào: mở tab mới.
	req, _ := http.NewRequest(http.MethodPut, fmt.Sprintf("http://127.0.0.1:%d/json/new?about:blank", port), nil)
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	var t struct {
		WS string `json:"webSocketDebuggerUrl"`
	}
	if err := json.NewDecoder(res.Body).Decode(&t); err != nil || t.WS == "" {
		return "", errors.New("không mở được tab mới")
	}
	return t.WS, nil
}

// open mở (hoặc dùng lại) Chrome của một shop.
func (s *shops) open(folder string) (opened, error) {
	if _, err := os.Stat(filepath.Join(s.chromeDir, folder)); err != nil {
		return opened{}, fmt.Errorf("không thấy profile Chrome %q trên máy này", folder)
	}
	dir := s.dir(folder)

	// Mỗi shop chỉ một Chrome: nếu Chrome của shop này đang mở (từ lượt chạy trước) thì dùng lại.
	s.mu.Lock()
	c := s.running[folder]
	if c != nil && c.done() {
		delete(s.running, folder) // người dùng đã tự đóng Chrome đó
		c = nil
	}
	s.mu.Unlock()
	if port := activePort(dir); port > 0 {
		if ws, err := pageTarget(port); err == nil {
			return opened{ws, "Dùng lại cửa sổ Chrome đang mở của shop này"}, nil
		}
	}
	// Chrome vẫn chạy mà không điều khiển được (vd. bị treo): tắt đi rồi mở lại,
	// vì Chrome thứ hai cùng thư mục dữ liệu sẽ không mở được.
	if c != nil {
		s.close(folder)
	}

	note, err := s.importLogin(folder)
	if err != nil {
		return opened{}, err
	}
	if err := noGoogleSignin(filepath.Join(dir, folder)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		note += fmt.Sprintf(" (Chưa tắt được đăng nhập Google trong Chrome của app: %v. Nếu Chrome đòi xác minh tài khoản Google, cứ đóng hộp đó.)", err)
	}
	os.Remove(filepath.Join(dir, "DevToolsActivePort"))
	args := append([]string{"--user-data-dir=" + dir, "--profile-directory=" + folder,
		"--remote-debugging-port=0", "--remote-allow-origins=" + s.origin,
		"--no-first-run", "--no-default-browser-check", "--hide-crash-restore-bubble", "--window-size=1320,900"},
		keepRunning...)
	cmd := exec.Command(s.exe, append(args, "about:blank")...)
	if err := s.start(cmd); err != nil {
		return opened{}, fmt.Errorf("không mở được Chrome: %v", err)
	}
	exited := make(chan struct{})
	go func() { cmd.Wait(); close(exited) }()
	s.mu.Lock()
	s.running[folder] = &shopChrome{cmd, exited}
	s.mu.Unlock()

	end := time.Now().Add(40 * time.Second)
	for time.Now().Before(end) {
		select {
		case <-exited:
			return opened{}, errors.New("Chrome vừa mở đã tắt. Hãy thử lại")
		case <-time.After(300 * time.Millisecond):
		}
		if port := activePort(dir); port > 0 {
			if ws, err := pageTarget(port); err == nil {
				return opened{ws, note}, nil
			}
		}
	}
	s.close(folder)
	return opened{}, errors.New("Chrome mở quá lâu không xong")
}

// close tắt Chrome của shop một cách nhẹ nhàng (để Chrome kịp lưu cookie), quá 10 giây thì tắt hẳn.
func (s *shops) close(folder string) {
	s.mu.Lock()
	c := s.running[folder]
	delete(s.running, folder)
	s.mu.Unlock()
	if c == nil {
		return
	}
	askToClose(c.cmd.Process)
	select {
	case <-c.exited:
	case <-time.After(10 * time.Second):
		c.cmd.Process.Kill()
		<-c.exited
	}
}

func (s *shops) closeAll() {
	s.mu.Lock()
	folders := make([]string, 0, len(s.running))
	for f := range s.running {
		folders = append(folders, f)
	}
	s.mu.Unlock()
	var wg sync.WaitGroup
	for _, f := range folders {
		wg.Add(1)
		go func(f string) { defer wg.Done(); s.close(f) }(f)
	}
	wg.Wait()
}

// noGoogleSignin tắt đăng nhập Google của Chrome trong bản sao profile (không đụng profile gốc).
//
// Bản sao chỉ có cookie, cố ý không có "chìa khoá" tài khoản Google của Chrome. Nếu để nguyên,
// Chrome thấy profile có tài khoản Google mà không có chìa khoá nên đòi "Xác minh đó là bạn".
// Tắt đăng nhập Google trong Chrome thì không còn gì để xác minh. Đăng nhập TikTok nằm trong
// cookie nên vẫn giữ nguyên.
func noGoogleSignin(profileDir string) error {
	path := filepath.Join(profileDir, "Preferences")
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var prefs map[string]any
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber() // giữ nguyên các số lớn
	if err := decoder.Decode(&prefs); err != nil {
		return err
	}
	signin, _ := prefs["signin"].(map[string]any)
	if signin == nil {
		signin = map[string]any{}
	}
	// "allowed_on_next_startup" là nút "Cho phép đăng nhập Chrome" trong Cài đặt: lúc khởi động,
	// Chrome lấy nó làm "allowed". Phải tắt cả hai, nếu không Chrome bật lại.
	allowed, ok1 := signin["allowed"].(bool)
	next, ok2 := signin["allowed_on_next_startup"].(bool)
	if ok1 && ok2 && !allowed && !next {
		return nil // đã tắt từ lần trước
	}
	signin["allowed"] = false
	signin["allowed_on_next_startup"] = false
	prefs["signin"] = signin
	out, err := json.Marshal(prefs)
	if err != nil {
		return err
	}
	temp := path + ".tam"
	if err := os.WriteFile(temp, out, 0o600); err != nil {
		return err
	}
	return os.Rename(temp, path)
}
