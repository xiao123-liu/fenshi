from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"
OUT.mkdir(exist_ok=True)

for size in (192, 512):
    image = Image.new("RGB", (size, size), "#0b1220")
    draw = ImageDraw.Draw(image)
    radius = int(size * 0.22)
    draw.rounded_rectangle(
        (int(size * 0.08), int(size * 0.08), int(size * 0.92), int(size * 0.92)),
        radius=radius,
        fill="#111d31",
        outline="#263957",
        width=max(2, size // 64),
    )
    candles = [
        (0.28, 0.42, 0.68, "#1fc98e"),
        (0.43, 0.31, 0.60, "#f2555a"),
        (0.58, 0.24, 0.52, "#f2555a"),
        (0.72, 0.35, 0.76, "#1fc98e"),
    ]
    for x, top, bottom, color in candles:
        cx = int(size * x)
        wick = max(3, size // 72)
        draw.line((cx, int(size * top), cx, int(size * bottom)), fill=color, width=wick)
        body_top = int(size * (top + 0.06))
        body_bottom = int(size * (bottom - 0.06))
        bw = int(size * 0.075)
        draw.rounded_rectangle(
            (cx - bw // 2, body_top, cx + bw // 2, body_bottom),
            radius=max(2, size // 80),
            fill=color,
        )
    points = [
        (int(size * 0.22), int(size * 0.70)),
        (int(size * 0.38), int(size * 0.58)),
        (int(size * 0.53), int(size * 0.61)),
        (int(size * 0.66), int(size * 0.43)),
        (int(size * 0.80), int(size * 0.30)),
    ]
    draw.line(points, fill="#ffca66", width=max(4, size // 40), joint="curve")
    image.save(OUT / f"icon-{size}.png")

print("PWA icons generated")
