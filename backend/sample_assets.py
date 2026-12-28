from pathlib import Path
from PIL import Image, ImageDraw, ImageFont


def ensure_sample_jewellery_images(upload_dir: Path) -> None:
    """Create crisp demonstration jewellery photos if they do not exist."""
    samples_dir = upload_dir / "samples"
    samples_dir.mkdir(parents=True, exist_ok=True)

    items = [
        ("necklace.png", "22K Temple Gold Necklace", "Hallmark HUID-9941 | 38.5g", (212, 175, 55), "necklace"),
        ("bangles.png", "22K Carved Gold Bangles (Pair)", "Hallmark HUID-7720 | 24.0g", (224, 186, 72), "bangles"),
        ("chain.png", "22K Rope Gold Chain", "Hallmark HUID-5508 | 18.2g", (201, 160, 48), "chain"),
        ("coins.png", "24K Sovereign Gold Coins (4x)", "Hallmark HUID-3319 | 32.0g", (235, 195, 68), "coins"),
    ]

    for filename, title, subtitle, gold_rgb, shape in items:
        target = samples_dir / filename
        if target.exists():
            continue

        img = Image.new("RGB", (640, 420), (247, 249, 252))
        draw = ImageDraw.Draw(img)

        # Elegant navy border & card background
        draw.rectangle([16, 16, 624, 404], fill=(255, 255, 255), outline=(10, 37, 64), width=3)
        draw.rectangle([16, 16, 624, 72], fill=(10, 37, 64))
        draw.rectangle([28, 86, 612, 320], fill=(250, 246, 236), outline=(200, 155, 60), width=2)

        # Draw stylized jewellery illustration
        cx, cy = 320, 200
        if shape == "necklace":
            draw.arc([210, 110, 430, 290], start=10, end=170, fill=gold_rgb, width=16)
            draw.arc([230, 128, 410, 272], start=15, end=165, fill=(166, 124, 30), width=4)
            draw.ellipse([302, 268, 338, 304], fill=gold_rgb, outline=(140, 102, 20), width=3)
        elif shape == "bangles":
            draw.ellipse([215, 125, 345, 255], outline=gold_rgb, width=14)
            draw.ellipse([295, 145, 425, 275], outline=(185, 142, 42), width=14)
        elif shape == "chain":
            for x in range(210, 430, 22):
                y_offset = int(28 * ((x - 320) / 110) ** 2)
                draw.ellipse([x - 14, 185 - y_offset, x + 14, 215 - y_offset], outline=gold_rgb, width=6)
        elif shape == "coins":
            for idx, (ox, oy) in enumerate([(250, 165), (330, 165), (290, 215), (370, 215)]):
                draw.ellipse([ox - 40, oy - 40, ox + 40, oy + 40], fill=gold_rgb, outline=(150, 112, 25), width=4)
                draw.ellipse([ox - 28, oy - 28, ox + 28, oy + 28], outline=(248, 226, 140), width=2)

        font_lg = ImageFont.load_default()
        draw.text((34, 34), "GOLDGUARD AI - VERIFIED VAULT PHOTO (SAMPLE)", fill=(235, 198, 102), font=font_lg)
        draw.text((34, 336), title, fill=(10, 37, 64), font=font_lg)
        draw.text((34, 362), subtitle, fill=(82, 98, 118), font=font_lg)
        draw.text((420, 362), "SAMPLE DEMO RECORD", fill=(166, 124, 30), font=font_lg)

        img.save(target, format="PNG")
