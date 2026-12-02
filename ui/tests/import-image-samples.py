"""Prepare private, local comparison samples. Requires Pillow; creates no import decisions."""
from base64 import b64decode
from hashlib import sha256
import io
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile
from PIL import Image


def source(path):
    with ZipFile(path) as archive:
        member = next(item for item in archive.infolist()
                      if item.filename.endswith(".html") and "1440px" in item.filename)
        if member.file_size > 2 * 1024 * 1024:
            raise ValueError("Local HTML sample exceeds the inspection limit")
        data = archive.read(member)
    value = re.search(rb"data:image/png;base64,([A-Za-z0-9+/=]+)", data)
    if not value:
        raise ValueError("Embedded PNG sample is missing")
    return b64decode(value[1], validate=True)


def describe(data):
    with Image.open(io.BytesIO(data)) as image:
        if max(image.size) > 8192 or image.width * image.height > 32 * 1024 * 1024:
            raise ValueError("Sample exceeds the image experiment dimensions")
        image.load()
        profile = image.info.get("icc_profile")
        return {
            "bytes": len(data), "sha256": sha256(data).hexdigest(), "size": image.size,
            "mode": image.mode, "alphaExtrema": image.convert("RGBA").getchannel("A").getextrema(),
            "iccSha256": sha256(profile).hexdigest() if profile else None,
            "metadataKeys": sorted(image.info.keys()),
        }, image.convert("RGBA").tobytes()


def main(flowspace_path, still_path, output):
    output.mkdir(parents=True, exist_ok=True)
    flowspace, still = source(flowspace_path), source(still_path)
    report = {}
    for name, data in (("flowspace.png", flowspace), ("still-original.png", still)):
        (output / name).write_bytes(data)
        report[name], _ = describe(data)
    _, original = describe(still)
    with Image.open(io.BytesIO(still)) as image:
        for name, fmt, opts in (
            ("still-lossless.png", "PNG", {"optimize": True}),
            ("still-lossless.webp", "WEBP", {"lossless": True, "method": 6}),
        ):
            stream = io.BytesIO()
            image.save(stream, fmt, **opts)
            data = stream.getvalue()
            report[name], pixels = describe(data)
            report[name]["pixelExact"] = pixels == original
            assert report[name]["pixelExact"]
            (output / name).write_bytes(data)
    # Small synthetic frames exercise the existing native frame-count limit.
    frames = [Image.new("RGB", (2, 2), "red" if i % 2 else "blue") for i in range(501)]
    frames[0].save(output / "many-frames.gif", save_all=True, append_images=frames[1:], duration=20, loop=0)
    (output / "pixel-review.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main(*(Path(arg) for arg in sys.argv[1:]))
