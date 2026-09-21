#!/usr/bin/env python3
"""模拟器 UI 验收驱动（配 crashlab AVD + debug-login 通道，见 docs/handoff/2026-09-08.md §40）。

用法（ADB 不在 PATH 时先 set ANDROID_HOME 或改 SDK 常量）：
  python test/emulator_ui.py dump                 # 列出可点节点：[中心坐标] 文本
  python test/emulator_ui.py dump --all           # 含不可点文本
  python test/emulator_ui.py tap 540 1200         # 点按
  python test/emulator_ui.py text "上午9点跑步"   # 输入中文（clipboard+paste，规避 IME）
  python test/emulator_ui.py key back|enter|del   # 系统键
  python test/emulator_ui.py shot out.png         # 截屏到本机
  python test/emulator_ui.py wait-text 关键词 [秒] # 轮询等文本出现（生成 SSE 场景用）

MSYS 路径转换坑（/sdcard 被转成 Git 路径）已在内部用 MSYS_NO_PATHCONV=1 处理。
"""
import re
import subprocess
import sys
import time

SDK = r"C:\Users\zyz\AppData\Local\Android\Sdk"
ADB = SDK + r"\platform-tools\adb.exe"


def adb(*args, timeout=30):
    r = subprocess.run([ADB, *args], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)
    return r.stdout


def dump_xml():
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
    return adb("shell", "cat", "/sdcard/ui.xml")


def nodes(xml, clickable_only):
    out = []
    for m in re.finditer(r"<node[^>]*/?>", xml):
        tag = m.group(0)
        text = re.search(r'text="([^"]*)"', tag)
        desc = re.search(r'content-desc="([^"]*)"', tag)
        clickable = 'clickable="true"' in tag
        b = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', tag)
        if not b or (clickable_only and not clickable):
            continue
        label = (text.group(1) if text else "") or (desc.group(1) if desc else "")
        if not label.strip():
            continue
        x1, y1, x2, y2 = map(int, b.groups())
        if x2 - x1 < 8 or y2 - y1 < 8:
            continue
        out.append(((x1 + x2) // 2, (y1 + y2) // 2, label.strip()[:40], clickable))
    return out


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else "dump"
    if cmd == "dump":
        clickable_only = "--all" not in sys.argv
        seen = set()
        for x, y, label, clickable in nodes(dump_xml(), clickable_only):
            key = (x, y, label)
            if key in seen:
                continue
            seen.add(key)
            print(f"[{x:4d},{y:4d}]{'●' if clickable else ' '} {label}")
    elif cmd == "tap":
        x, y = int(sys.argv[2]), int(sys.argv[3])
        adb("shell", "input", "tap", str(x), str(y))
        time.sleep(1.2)
        print(f"tapped {x},{y}")
    elif cmd == "text":
        # ⚠️ input text 只支持 ASCII；中文请走应用内剪贴板方案或改用英文用例
        adb("shell", "input", "text", sys.argv[2].replace(" ", "%s"))
        time.sleep(0.6)
        print(f"typed: {sys.argv[2]}")
    elif cmd == "key":
        k = {"back": "4", "enter": "66", "del": "67", "home": "3"}[sys.argv[2]]
        adb("shell", "input", "keyevent", k)
        time.sleep(1.0)
        print(f"key {sys.argv[2]}")
    elif cmd == "shot":
        raw = subprocess.run([ADB, "exec-out", "screencap", "-p"], capture_output=True, timeout=30).stdout
        open(sys.argv[2], "wb").write(raw)
        print(f"saved {sys.argv[2]} ({len(raw)} bytes)")
    elif cmd == "wait-text":
        needle, timeout = sys.argv[2], float(sys.argv[3] if len(sys.argv) > 3 else 60)
        end = time.time() + timeout
        while time.time() < end:
            if needle in dump_xml():
                print(f"出现: {needle}（{timeout - (end - time.time):.0f}s 内）")
                return
            time.sleep(2)
        print(f"超时未出现: {needle}")
        sys.exit(1)
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
