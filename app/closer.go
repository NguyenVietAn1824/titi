package main

import (
	"sync"
	"time"
)

// closer tắt Chrome giao diện khi người dùng đóng cửa sổ app.
//
// Trên Mac, đóng cửa sổ không làm Chrome tắt (Chrome vẫn chạy ngầm), nên app sẽ chờ mãi.
// Vì vậy lúc cửa sổ đóng, trang gửi /api/bye. Nếu sau một lúc không có yêu cầu nào khác
// (tức là không phải trang vừa tải lại), app nhờ Chrome giao diện tự tắt rồi dọn dẹp như thường.
type closer struct {
	wait time.Duration

	mu    sync.Mutex
	timer *time.Timer
	done  func()
}

func (c *closer) setDone(done func()) {
	c.mu.Lock()
	c.done = done
	c.mu.Unlock()
}

// bye: trang báo cửa sổ sắp đóng.
func (c *closer) bye() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.timer != nil {
		c.timer.Stop()
	}
	c.timer = time.AfterFunc(c.wait, func() {
		c.mu.Lock()
		done := c.done
		c.mu.Unlock()
		if done != nil {
			done()
		}
	})
}

// alive: trang vẫn còn (vừa có yêu cầu mới), huỷ việc tắt.
func (c *closer) alive() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.timer != nil {
		c.timer.Stop()
		c.timer = nil
	}
}
