// makefat gộp nhiều file chạy macOS (mỗi file một loại chip) thành một file "universal"
// chạy được cả trên Mac chip Intel lẫn Mac chip Apple (M1, M2…).
//
//	go run . <file-ra> <file-vào-1> <file-vào-2> …
package main

import (
	"debug/macho"
	"encoding/binary"
	"fmt"
	"os"
)

const align = 14 // các phần nằm ở vị trí chia hết cho 2^14 = 16 KB (yêu cầu của chip Apple)

func main() {
	if len(os.Args) < 4 {
		fail(fmt.Errorf("cách dùng: makefat <file-ra> <file-vào>…"))
	}
	if err := makeFat(os.Args[1], os.Args[2:]); err != nil {
		fail(err)
	}
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "makefat:", err)
	os.Exit(1)
}

func makeFat(out string, inputs []string) error {
	type part struct {
		cpu, sub uint32
		data     []byte
		offset   uint32
	}
	var parts []part
	offset := uint32(1 << align)
	for _, in := range inputs {
		data, err := os.ReadFile(in)
		if err != nil {
			return err
		}
		f, err := macho.Open(in)
		if err != nil {
			return fmt.Errorf("%s: không phải file chạy macOS: %w", in, err)
		}
		if f.Cpu == macho.CpuArm64 && !signed(f) {
			f.Close()
			return fmt.Errorf("%s: chưa có chữ ký, Mac chip Apple sẽ không chạy (hãy build bằng Go với CGO_ENABLED=0)", in)
		}
		parts = append(parts, part{uint32(f.Cpu), f.SubCpu, data, offset})
		f.Close()
		offset += uint32(len(data))
		offset = (offset + 1<<align - 1) &^ (1<<align - 1)
	}

	buf := make([]byte, offset)
	be := binary.BigEndian
	be.PutUint32(buf[0:], macho.MagicFat)
	be.PutUint32(buf[4:], uint32(len(parts)))
	for i, p := range parts {
		h := buf[8+20*i:]
		be.PutUint32(h[0:], p.cpu)
		be.PutUint32(h[4:], p.sub)
		be.PutUint32(h[8:], p.offset)
		be.PutUint32(h[12:], uint32(len(p.data)))
		be.PutUint32(h[16:], align)
		copy(buf[p.offset:], p.data)
	}
	buf = buf[:int(parts[len(parts)-1].offset)+len(parts[len(parts)-1].data)]
	if err := os.WriteFile(out, buf, 0o755); err != nil {
		return err
	}
	// Đọc lại để chắc file đúng định dạng.
	fat, err := macho.OpenFat(out)
	if err != nil {
		return fmt.Errorf("file gộp bị lỗi: %w", err)
	}
	defer fat.Close()
	if len(fat.Arches) != len(parts) {
		return fmt.Errorf("file gộp có %d phần, cần %d", len(fat.Arches), len(parts))
	}
	return nil
}

// signed: file có chữ ký (dù là chữ ký ad-hoc). Mac chip Apple chỉ chạy file đã ký.
func signed(f *macho.File) bool {
	const lcCodeSignature = 0x1d
	for _, l := range f.Loads {
		if raw := l.Raw(); len(raw) >= 4 && f.ByteOrder.Uint32(raw) == lcCodeSignature {
			return true
		}
	}
	return false
}
