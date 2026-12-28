"""Load one public image without sending credentials or following local redirects."""
from contextlib import closing
import hashlib
from http.client import HTTPConnection, HTTPSConnection, HTTPException
from io import BytesIO
import ipaddress
from pathlib import Path
import socket
from urllib.parse import quote, urljoin, urlsplit

MAX_BYTES = 32 * 1024 * 1024
MAX_PIXELS = 32_000_000
FORMATS = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp", "GIF": "gif"}


def _public_socket(address, timeout, source_address=None):
    # Resolve once and connect to that exact address. HTTPSConnection still
    # uses the original hostname for TLS verification and the Host header.
    for family, kind, proto, _, target in socket.getaddrinfo(*address, type=socket.SOCK_STREAM):
        ip = ipaddress.ip_address(target[0])
        if ip.version == 6:
            ip = ip.ipv4_mapped or ip
        if not ip.is_global or ip.is_multicast or ip.is_reserved:
            continue
        sock = socket.socket(family, kind, proto)
        try:
            sock.settimeout(timeout)
            sock.connect(target)
            return sock
        except OSError:
            sock.close()
    raise ValueError("Cannot connect to this image host. Use a reachable public URL.")


def download(url):
    for _ in range(4):
        parts = urlsplit(url)
        if (parts.scheme not in ("https", "http") or not parts.hostname or parts.username is not None
                or parts.port not in (None, 80, 443) or "%" in parts.hostname):
            raise ValueError("Use a direct public HTTP or HTTPS image URL without login details.")
        connection = HTTPSConnection if parts.scheme == "https" else HTTPConnection
        path = quote(parts.path or "/", safe="/%:@!$&'()*+,;=-._~")
        if parts.query:
            path += "?" + quote(parts.query, safe="/?%:@!$&'()*+,;=-._~")
        try:
            with closing(connection(parts.hostname, parts.port, timeout=15)) as client:
                client._create_connection = _public_socket
                client.request("GET", path, headers={"User-Agent": "PromptEnvy/1.0", "Accept": "image/*"})
                with client.getresponse() as response:
                    if response.status in (301, 302, 303, 307, 308) and response.getheader("Location"):
                        url = urljoin(url, response.getheader("Location"))
                        continue
                    if response.status != 200:
                        raise ValueError(f"Image download returned HTTP {response.status}. Check the direct link.")
                    if response.length is not None and response.length > MAX_BYTES:
                        raise ValueError("Image download exceeds 32 MiB.")
                    data = response.read(MAX_BYTES + 1)
                    if len(data) > MAX_BYTES:
                        raise ValueError("Image download exceeds 32 MiB.")
                    return data
        except (OSError, HTTPException) as exc:
            raise ValueError("Image download failed. Check the connection and URL.") from exc
    raise ValueError("Too many image redirects.")


class EnvyLoadImageURL:
    CATEGORY = "PromptEnvy"
    FUNCTION = "load"
    RETURN_TYPES = ("IMAGE", "MASK")
    RETURN_NAMES = ("image", "mask")
    DESCRIPTION = "Download one public image. Paste a direct link or connect Envy Info's source_url. Animated files use frame one."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "url": ("STRING", {"default": "", "dynamicPrompts": False, "tooltip": "Direct PNG, JPEG, WebP or GIF link."}),
            "save_original": ("BOOLEAN", {"default": False, "tooltip": "Keep the original file in input/PromptEnvy."}),
        }}

    def load(self, url, save_original=False):
        import numpy as np
        import torch
        from PIL import Image, ImageOps

        data = download(url.strip())
        try:
            with Image.open(BytesIO(data), formats=list(FORMATS)) as image:
                if image.width * image.height > MAX_PIXELS:
                    raise ValueError("Image exceeds 32 megapixels.")
                extension = FORMATS[image.format]
                rgba = ImageOps.exif_transpose(image).convert("RGBA")
                pixels = torch.from_numpy(np.array(rgba)).float().div_(255)
        except (OSError, Image.DecompressionBombError) as exc:
            raise ValueError("Expected a valid PNG, JPEG, WebP or GIF. Use the image URL, not a gallery page.") from exc
        if save_original:
            import folder_paths
            folder = Path(folder_paths.get_input_directory()) / "PromptEnvy"
            folder.mkdir(exist_ok=True)
            path = folder / f"{hashlib.sha256(data).hexdigest()}.{extension}"
            try:
                with path.open("xb") as stream:
                    stream.write(data)
            except FileExistsError:
                pass
            print(f"[EnvyPrompt] Original image · {path}")
        return pixels[None, :, :, :3].contiguous(), (1 - pixels[None, :, :, 3])
