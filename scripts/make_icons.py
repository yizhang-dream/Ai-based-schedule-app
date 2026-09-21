# Inkstone 风格 PWA 图标生成：纯色纸底 + 书脊线 + 刊号元素（VOL./NO.）
# 输出：public/icons/icon-192.png、icon-512.png、icon-maskable-512.png（maskable 安全区内缩 20%）
# 仅依赖 PIL（托管 Python 自带），无新增 npm 依赖。
from PIL import Image, ImageDraw, ImageFont
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

PAPER = "#f2f4ee"   # salt 主题 --bg-primary
ACCENT = "#5a7a48"  # salt 主题 --accent-primary
INK = "#2a3224"     # salt 主题 --text-primary
BORDER = "#c8d0bc"  # salt 主题 --border-color

MONO = "C:/Windows/Fonts/consolab.ttf"   # JetBrains Mono 替代：Consola Bold
SERIF = "C:/Windows/Fonts/simsun.ttc"    # 衬线中文（宋体，simsunb.ttf 缺字形不可用）


def draw_icon(size: int, inset_ratio: float, path: Path) -> None:
    img = Image.new("RGB", (size, size), PAPER)
    d = ImageDraw.Draw(img)

    inset = round(size * inset_ratio)
    x0, y0, x1, y1 = inset, inset, size - inset, size - inset
    cw = x1 - x0  # 内容区宽

    # 书脊线（Inkstone 视觉签名），占内容区宽度的 14%
    spine_w = max(2, round(cw * 0.14))
    d.rectangle([x0, y0, x0 + spine_w, y1], fill=ACCENT)

    # 内容区（书脊线右侧）
    cx0 = x0 + spine_w
    ccx = (cx0 + x1) // 2  # 内容区水平中心

    # 刊号上标 VOL.1
    mono_sm = ImageFont.truetype(MONO, max(8, round(cw * 0.075)))
    d.text((ccx, y0 + round(cw * 0.16)), "VOL.1", font=mono_sm, fill=ACCENT, anchor="mm")

    # 主标「志」（衬线大字）
    serif_big = ImageFont.truetype(SERIF, round(cw * 0.52))
    d.text((ccx, y0 + round(cw * 0.47)), "志", font=serif_big, fill=INK, anchor="mm")

    # 刊号下标 NO.1 + 上方细分隔线
    rule_w = round(cw * 0.30)
    rule_y = y0 + round(cw * 0.72)
    d.rectangle([ccx - rule_w // 2, rule_y, ccx + rule_w // 2, rule_y + max(1, size // 128)], fill=BORDER)
    d.text((ccx, y0 + round(cw * 0.84)), "NO.1", font=mono_sm, fill=ACCENT, anchor="mm")

    img.save(path, "PNG")
    print(f"  {path.name}: {size}x{size} (inset {inset_ratio:.0%})")


if __name__ == "__main__":
    draw_icon(192, 0.06, OUT / "icon-192.png")
    draw_icon(512, 0.06, OUT / "icon-512.png")
    draw_icon(512, 0.20, OUT / "icon-maskable-512.png")  # maskable 安全区内缩 20%
    print("done ->", OUT)
