package main

// Máy chủ nhỏ trong máy (127.0.0.1) phục vụ giao diện và các việc giao diện không tự làm được:
// đọc profile Chrome, mở Chrome cho shop, lưu file kết quả, nhớ cài đặt.

import (
	"crypto/rand"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
)

//go:embed ui
var uiFiles embed.FS

type server struct {
	token      string
	address    string // 127.0.0.1:cổng
	chromeDir  string
	dataDir    string
	resultDirs []string
	shops      *shops
	openFolder func(string)
	closer     *closer // nil: không theo dõi lúc đóng cửa sổ

	mu        sync.Mutex
	resultDir string
}

func newToken() string {
	b := make([]byte, 16)
	rand.Read(b)
	return hex.EncodeToString(b)
}

var safeFile = regexp.MustCompile(`^[\w.-]{1,120}$`)

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": message})
}

// saveResult ghi file kết quả vào thư mục đầu tiên ghi được.
func (s *server) saveResult(name string, content []byte) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var last error
	dirs := s.resultDirs
	if s.resultDir != "" {
		dirs = append([]string{s.resultDir}, dirs...)
	}
	for _, dir := range dirs {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			last = err
			continue
		}
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, content, 0o644); err != nil {
			last = err
			continue
		}
		s.resultDir = dir
		return path, nil
	}
	return "", last
}

func (s *server) handler() http.Handler {
	static, _ := fs.Sub(uiFiles, "ui")
	files := http.FileServer(http.FS(static))
	settingsFile := filepath.Join(s.dataDir, "cai-dat.json")

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != s.address { // chặn trang web lạ gọi vào qua tên miền trỏ về máy
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		w.Header().Set("Content-Security-Policy", "default-src 'self'; connect-src 'self' ws://127.0.0.1:*; img-src 'self' data:; style-src 'self' 'unsafe-inline'")
		w.Header().Set("Cache-Control", "no-store")
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			if r.Method != http.MethodGet {
				http.Error(w, "method", http.StatusMethodNotAllowed)
				return
			}
			files.ServeHTTP(w, r)
			return
		}
		if r.Header.Get("X-Token") != s.token {
			fail(w, http.StatusForbidden, "sai mã")
			return
		}
		if s.closer != nil {
			if r.URL.Path == "/api/bye" {
				s.closer.bye()
				writeJSON(w, map[string]bool{"ok": true})
				return
			}
			s.closer.alive()
		}
		var body struct {
			Folder  string          `json:"folder"`
			Name    string          `json:"name"`
			Content string          `json:"content"`
			Data    json.RawMessage `json:"data"`
		}
		if r.Method == http.MethodPost {
			if err := json.NewDecoder(io.LimitReader(r.Body, 20<<20)).Decode(&body); err != nil {
				fail(w, http.StatusBadRequest, "dữ liệu sai")
				return
			}
		}
		switch r.URL.Path {
		case "/api/profiles":
			list, err := listProfiles(s.chromeDir)
			if err != nil {
				message := "Không đọc được danh sách profile Chrome: " + err.Error()
				if errors.Is(err, fs.ErrNotExist) {
					message = "Chưa thấy dữ liệu Google Chrome trên máy này. Hãy mở Chrome, đăng nhập các shop, rồi bấm Tải lại ở trang Shop."
				}
				fail(w, http.StatusInternalServerError, message)
				return
			}
			writeJSON(w, list)
		case "/api/open":
			o, err := s.shops.open(body.Folder)
			if err != nil {
				fail(w, http.StatusInternalServerError, err.Error())
				return
			}
			writeJSON(w, o)
		case "/api/close":
			s.shops.close(body.Folder)
			writeJSON(w, map[string]bool{"ok": true})
		case "/api/closeAll":
			s.shops.closeAll()
			writeJSON(w, map[string]bool{"ok": true})
		case "/api/running":
			writeJSON(w, s.shops.live())
		case "/api/save":
			if !safeFile.MatchString(body.Name) {
				fail(w, http.StatusBadRequest, "tên file sai")
				return
			}
			path, err := s.saveResult(body.Name, []byte(body.Content))
			if err != nil {
				fail(w, http.StatusInternalServerError, "Không lưu được file kết quả: "+err.Error())
				return
			}
			writeJSON(w, map[string]string{"path": path})
		case "/api/folder":
			s.mu.Lock()
			dir := s.resultDir
			s.mu.Unlock()
			if dir == "" {
				fail(w, http.StatusNotFound, "Chưa có file kết quả")
				return
			}
			s.openFolder(dir)
			writeJSON(w, map[string]bool{"ok": true})
		case "/api/settings":
			if r.Method == http.MethodPost {
				if !json.Valid(body.Data) || len(body.Data) > 1<<20 {
					fail(w, http.StatusBadRequest, "cài đặt sai")
					return
				}
				os.MkdirAll(s.dataDir, 0o700)
				os.WriteFile(settingsFile, body.Data, 0o600)
				writeJSON(w, map[string]bool{"ok": true})
				return
			}
			data, err := os.ReadFile(settingsFile)
			if err != nil || !json.Valid(data) {
				data = []byte("{}")
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Write(data)
		default:
			fail(w, http.StatusNotFound, fmt.Sprintf("không có %s", r.URL.Path))
		}
	})
}
