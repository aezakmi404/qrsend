<div align="center"> <img src="assets/logo.png" width="128" alt="QRsend logo">

# QRsend

**Simple tool for sending text and files between devices with QR codes.**

Nothing leaves your screen except light.

[Use in browser](https://aezakmi404.github.io/qrsend/) · [Firefox (coming soon)](https://www.mozilla.org/firefox/)

[Privacy](#privacy)

</div>

---

## How it works

<table>
<tr><td>Verified</td><td>CRC32 on every frame, SHA-256 on the whole transfer before anything is delivered.</td></tr>
<tr><td>Optional encryption</td><td>one-time key, X-Wing (ML-KEM-768 + X25519), HKDF-SHA256, AES-256-GCM.</td></tr>
</table>

both devices run QRsend. frames are binary packets, not plain text, so a generic QR scanner will not show the content.

## Build extension

```sh
sh scripts/build-xpi.sh
```

## Run web locally

```sh
python3 -m http.server
```

open `http://localhost:8000`.

## Privacy

the camera is used only when you press a scan button & offline.

## License

[GPL-3.0](LICENSE)
