package main

// Đọc danh sách profile Chrome trên máy (tên profile và Gmail đăng nhập trong đó).

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

type profile struct {
	Folder string   `json:"folder"` // thư mục profile, ví dụ "Profile 2"
	Name   string   `json:"name"`   // tên hiện trên Chrome
	Emails []string `json:"emails"`
}

// listProfiles trả về các profile Chrome, profile dùng gần nhất đứng trước.
func listProfiles(chromeDir string) ([]profile, error) {
	data, err := os.ReadFile(filepath.Join(chromeDir, "Local State"))
	if err != nil {
		return nil, err
	}
	var state struct {
		Profile struct {
			InfoCache map[string]struct {
				Name       string  `json:"name"`
				UserName   string  `json:"user_name"`
				ActiveTime float64 `json:"active_time"`
			} `json:"info_cache"`
		} `json:"profile"`
	}
	if err := json.Unmarshal(data, &state); err != nil {
		return nil, err
	}
	cache := state.Profile.InfoCache
	folders := make([]string, 0, len(cache))
	for folder := range cache {
		if _, err := os.Stat(filepath.Join(chromeDir, folder)); err == nil {
			folders = append(folders, folder)
		}
	}
	sort.Slice(folders, func(i, j int) bool {
		a, b := cache[folders[i]].ActiveTime, cache[folders[j]].ActiveTime
		if a != b {
			return a > b
		}
		return folders[i] < folders[j]
	})

	list := []profile{}
	for _, folder := range folders {
		p := profile{Folder: folder, Name: cache[folder].Name, Emails: []string{}}
		emails := []string{cache[folder].UserName}
		if data, err := os.ReadFile(filepath.Join(chromeDir, folder, "Preferences")); err == nil {
			var preferences struct {
				AccountInfo []struct {
					Email string `json:"email"`
				} `json:"account_info"`
			}
			if json.Unmarshal(data, &preferences) == nil {
				for _, info := range preferences.AccountInfo {
					emails = append(emails, info.Email)
				}
			}
		}
		seen := map[string]bool{}
		for _, email := range emails {
			email = strings.ToLower(strings.TrimSpace(email))
			if email != "" && !seen[email] {
				seen[email] = true
				p.Emails = append(p.Emails, email)
			}
		}
		list = append(list, p)
	}
	return list, nil
}
