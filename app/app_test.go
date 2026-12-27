package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func write(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func fakeChrome(t *testing.T) string {
	dir := t.TempDir()
	write(t, filepath.Join(dir, "Local State"), `{"profile":{"info_cache":{
		"Default":{"name":"Cá nhân","user_name":"me@gmail.com","active_time":5},
		"Profile 2":{"name":"An","user_name":"VietAn@Gmail.com","active_time":9},
		"Profile 9":{"name":"Đã xóa","user_name":"gone@gmail.com","active_time":1}}}}`)
	write(t, filepath.Join(dir, "Default", "Preferences"), `{"account_info":[{"email":"me@gmail.com"},{"email":"shop2@gmail.com"}]}`)
	write(t, filepath.Join(dir, "Profile 2", "Preferences"), `{}`)
	write(t, filepath.Join(dir, "Profile 2", "Network", "Cookies"), "cookie-v1")
	write(t, filepath.Join(dir, "Profile 2", "Local Storage", "leveldb", "000003.log"), "ls")
	write(t, filepath.Join(dir, "Profile 2", "History"), "không được chép")
	write(t, filepath.Join(dir, "Profile 2", "Login Data"), "mật khẩu, không được chép")
	return dir
}

func TestListProfiles(t *testing.T) {
	list, err := listProfiles(fakeChrome(t))
	if err != nil {
		t.Fatal(err)
	}
	got, _ := json.Marshal(list)
	want := `[{"folder":"Profile 2","name":"An","emails":["vietan@gmail.com"]},{"folder":"Default","name":"Cá nhân","emails":["me@gmail.com","shop2@gmail.com"]}]`
	if string(got) != want {
		t.Fatalf("got %s\nwant %s", got, want)
	}
}

func TestImportLogin(t *testing.T) {
	chrome := fakeChrome(t)
	s := newShops(chrome, t.TempDir(), "chrome")
	note, err := s.importLogin("Profile 2")
	if err != nil || !strings.Contains(note, "Đã chép") {
		t.Fatal(note, err)
	}
	copyDir := filepath.Join(s.dir("Profile 2"), "Profile 2")
	for _, f := range []string{"Network/Cookies", "Local Storage/leveldb/000003.log", "Preferences", "../Local State"} {
		if _, err := os.Stat(filepath.Join(copyDir, f)); err != nil {
			t.Errorf("thiếu %s", f)
		}
	}
	for _, f := range []string{"History", "Login Data"} {
		if _, err := os.Stat(filepath.Join(copyDir, f)); err == nil {
			t.Errorf("không được chép %s", f)
		}
	}

	// Profile chưa đổi: không chép lại.
	if note, _ := s.importLogin("Profile 2"); !strings.Contains(note, "lần trước") {
		t.Fatal(note)
	}

	// Cookie mới hơn: chép lại.
	time.Sleep(20 * time.Millisecond)
	write(t, filepath.Join(chrome, "Profile 2", "Network", "Cookies"), "cookie-v2")
	if note, _ := s.importLogin("Profile 2"); !strings.Contains(note, "chép lại") {
		t.Fatal(note)
	}
	if b, _ := os.ReadFile(filepath.Join(copyDir, "Network", "Cookies")); string(b) != "cookie-v2" {
		t.Fatalf("cookie = %s", b)
	}

	// Chép lỗi giữa chừng (như file bị Chrome khóa trên Windows): giữ bản cũ.
	time.Sleep(20 * time.Millisecond)
	write(t, filepath.Join(chrome, "Profile 2", "Network", "Cookies"), "cookie-v3")
	os.Chmod(filepath.Join(chrome, "Profile 2", "Preferences"), 0)
	defer os.Chmod(filepath.Join(chrome, "Profile 2", "Preferences"), 0o600)
	if os.Getuid() != 0 {
		note, err := s.importLogin("Profile 2")
		if err != nil || !strings.Contains(note, "bản chép lần trước") {
			t.Fatal(note, err)
		}
		if b, _ := os.ReadFile(filepath.Join(copyDir, "Network", "Cookies")); string(b) != "cookie-v2" {
			t.Fatalf("bản cũ bị hỏng: %s", b)
		}
		// Chưa có bản chép nào mà chép lỗi: báo lỗi rõ ràng.
		s2 := newShops(chrome, t.TempDir(), "chrome")
		if _, err := s2.importLogin("Profile 2"); err == nil || !strings.Contains(err.Error(), "tắt hẳn Chrome") {
			t.Fatal(err)
		}
	}
}

func TestServerGuards(t *testing.T) {
	s := &server{token: "abc", address: "127.0.0.1:1", chromeDir: fakeChrome(t), dataDir: t.TempDir(), resultDirs: []string{t.TempDir()}, openFolder: func(string) {}}
	s.shops = newShops(s.chromeDir, s.dataDir, "chrome")
	h := s.handler()
	do := func(method, path, host, token, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Host = host
		if token != "" {
			r.Header.Set("X-Token", token)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	if w := do("GET", "/", "evil.com", "", ""); w.Code != http.StatusForbidden {
		t.Fatal("host lạ phải bị chặn", w.Code)
	}
	if w := do("GET", "/", s.address, "", ""); w.Code != 200 || !strings.Contains(w.Body.String(), "Tạo khuyến mãi TikTok") {
		t.Fatal("trang chính", w.Code)
	}
	if w := do("GET", "/api/profiles", s.address, "sai", ""); w.Code != http.StatusForbidden {
		t.Fatal("sai mã phải bị chặn", w.Code)
	}
	if w := do("GET", "/api/profiles", s.address, "abc", ""); w.Code != 200 || !strings.Contains(w.Body.String(), "vietan@gmail.com") {
		t.Fatal("profiles", w.Code, w.Body.String())
	}
	if w := do("POST", "/api/save", s.address, "abc", `{"name":"../x.csv","content":"a"}`); w.Code != http.StatusBadRequest {
		t.Fatal("tên file có ../ phải bị chặn", w.Code)
	}
	w := do("POST", "/api/save", s.address, "abc", `{"name":"ket-qua.csv","content":"ok"}`)
	var saved struct{ Path string }
	json.Unmarshal(w.Body.Bytes(), &saved)
	if b, _ := os.ReadFile(saved.Path); string(b) != "ok" {
		t.Fatal("lưu kết quả", w.Body.String())
	}
	do("POST", "/api/settings", s.address, "abc", `{"data":{"testMode":false}}`)
	if w := do("GET", "/api/settings", s.address, "abc", ""); strings.TrimSpace(w.Body.String()) != `{"testMode":false}` {
		t.Fatal("cài đặt", w.Body.String())
	}
	if w := do("POST", "/api/open", s.address, "abc", `{"folder":"Profile 7"}`); w.Code == 200 || !strings.Contains(w.Body.String(), "không thấy profile") {
		t.Fatal("profile không có", w.Body.String())
	}
}

func TestCloseWithWindow(t *testing.T) {
	closed := make(chan bool, 4)
	c := &closer{wait: 80 * time.Millisecond}
	c.setDone(func() { closed <- true })
	s := &server{token: "abc", address: "127.0.0.1:1", chromeDir: fakeChrome(t), dataDir: t.TempDir(), openFolder: func(string) {}, closer: c}
	s.shops = newShops(s.chromeDir, s.dataDir, "chrome")
	h := s.handler()
	do := func(path, token string) int {
		r := httptest.NewRequest("POST", path, strings.NewReader("{}"))
		r.Host = s.address
		r.Header.Set("X-Token", token)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	waitFor := func(want bool) {
		t.Helper()
		select {
		case <-closed:
			if !want {
				t.Fatal("không được tắt")
			}
		case <-time.After(300 * time.Millisecond):
			if want {
				t.Fatal("phải tắt")
			}
		}
	}

	if do("/api/bye", "sai") != http.StatusForbidden {
		t.Fatal("sai mã phải bị chặn")
	}
	waitFor(false)

	// Tải lại trang: báo đóng rồi có yêu cầu mới ngay, không được tắt.
	do("/api/bye", "abc")
	do("/api/settings", "abc")
	waitFor(false)

	// Đóng cửa sổ thật: không còn yêu cầu nào, phải tắt.
	if do("/api/bye", "abc") != 200 {
		t.Fatal("bye")
	}
	waitFor(true)
}

func TestNoGoogleSignin(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "Preferences")
	write(t, path, `{"account_info":[{"email":"a@gmail.com"}],"signin":{"allowed":true,"x":1},"big":12345678901234567890,"profile":{"name":"Shop A"}}`)
	if err := noGoogleSignin(dir); err != nil {
		t.Fatal(err)
	}
	var prefs map[string]any
	data, _ := os.ReadFile(path)
	d := json.NewDecoder(strings.NewReader(string(data)))
	d.UseNumber()
	if err := d.Decode(&prefs); err != nil {
		t.Fatal(err)
	}
	signin := prefs["signin"].(map[string]any)
	if signin["allowed"] != false || signin["allowed_on_next_startup"] != false || signin["x"] != json.Number("1") {
		t.Fatal("signin", signin)
	}
	if prefs["big"] != json.Number("12345678901234567890") || prefs["profile"].(map[string]any)["name"] != "Shop A" {
		t.Fatal("phải giữ nguyên phần còn lại", string(data))
	}
	before, _ := os.Stat(path)
	if err := noGoogleSignin(dir); err != nil { // lần 2: đã tắt rồi, không ghi lại
		t.Fatal(err)
	}
	if after, _ := os.Stat(path); !after.ModTime().Equal(before.ModTime()) {
		t.Fatal("không cần ghi lại")
	}
	if err := noGoogleSignin(t.TempDir()); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("thiếu Preferences", err)
	}
}

// Mở lại shop đang có Chrome của app thì dùng lại, không mở Chrome thứ hai.
func TestOpenReusesChrome(t *testing.T) {
	devtools := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`[{"type":"page","url":"about:blank","webSocketDebuggerUrl":"ws://127.0.0.1/devtools/page/1"}]`))
	}))
	port := devtools.URL[strings.LastIndex(devtools.URL, ":")+1:]
	s := newShops(fakeChrome(t), t.TempDir(), "/bin/sleep")
	starts := 0
	s.start = func(c *exec.Cmd) error {
		starts++
		os.WriteFile(filepath.Join(s.dir("Profile 2"), "DevToolsActivePort"), []byte(port+"\n/devtools/browser/x"), 0o600)
		c.Args = []string{"sleep", "30"}
		return c.Start()
	}
	for i := 0; i < 3; i++ {
		if o, err := s.open("Profile 2"); err != nil || o.Page == "" {
			t.Fatal(o, err)
		}
	}
	if starts != 1 {
		t.Fatalf("mở %d Chrome, phải là 1", starts)
	}
	if live := s.live(); len(live) != 1 || live[0] != "Profile 2" {
		t.Fatal(live)
	}

	// Người dùng tự đóng Chrome của shop: lần sau mở Chrome mới.
	s.mu.Lock()
	c := s.running["Profile 2"]
	s.mu.Unlock()
	c.cmd.Process.Kill()
	<-c.exited
	devtools.Close()
	if live := s.live(); len(live) != 0 {
		t.Fatal(live)
	}
	devtools = httptest.NewServer(devtools.Config.Handler)
	defer devtools.Close()
	port = devtools.URL[strings.LastIndex(devtools.URL, ":")+1:]
	if _, err := s.open("Profile 2"); err != nil || starts != 2 {
		t.Fatal(err, starts)
	}
	s.closeAll()
	if live := s.live(); len(live) != 0 {
		t.Fatal(live)
	}
}
