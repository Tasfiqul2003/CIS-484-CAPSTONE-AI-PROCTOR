# Running the stack on the air-gapped lab box

The JMU AI Lab box (`cybros@192.168.10.254`, Ubuntu 26.04, RTX PRO 2000
Blackwell) has **no internet and no sudo**. `runpod_setup.sh` describes how to
build these environments *with* internet; this file records what the box
actually needs, because several things that `pip install` solves for free on a
pod have to be carried in by hand here.

Everything below is on the box's filesystem only. It is not in git, and it will
not survive a reimage.

## Starting the stack

Order matters. Ollama must be running before the avatar script, or the script
aborts looking for `qwen3:4b-instruct` in its own empty model directory.

```bash
# 1. exam stack (reads .env, no inline variables needed)
cd ~/repo/CIS-484-CAPSTONE-AI-PROCTOR
podman compose -p oralexam-developer -f compose.developer.yaml up -d

# 2. frontend (vite on the host, not in a container)
cd frontend
nohup node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 8100 --strictPort > ~/vite.log 2>&1 &
cd ..

# 3. ollama BEFORE the avatar
podman start ollama
curl -s http://127.0.0.1:8105/api/tags | head -c 200

# 4. avatar (loads ~11 GB onto the GPU; ready in 1-2 min)
cd ~/avatar
HF_HUB_OFFLINE=1 HOST=192.168.10.254 AVATAR_SERVICE_TOKEN="$(cat ~/.avatar-service-token)" nohup bash ~/repo/CIS-484-CAPSTONE-AI-PROCTOR/avatar/start_avatar_box.sh > ~/avatar/start.log 2>&1 &
```

Readiness: `curl -s -H "x-avatar-token: $(cat ~/.avatar-service-token)" http://192.168.10.254:8103/service/status`

Shutting down: `pkill -f avatar_app.py` frees ~11 GB of VRAM and takes the
render worker with it. Leave the containers; they are CPU-only.

Ports (our assigned 8100-8199 range): 8100 frontend, 8101 backend, 8102
Postgres, 8103 avatar, 8104 FlashHead render worker, 8105 Ollama.

## Getting to the box from a laptop

The box is on `192.168.10.0/24` but `AI_LAB_groupB` hands out `192.168.20.x`,
so macOS needs an explicit route, and it goes stale with every new DHCP lease:

```bash
sudo route -n delete -net 192.168.10.0/24 2>/dev/null
sudo route -n add -net 192.168.10.0/24 192.168.20.1
ssh cybros@192.168.10.254
```

`Can't assign requested address` means a stale route, not a dead box. Tunnel
`ssh -N -L 8100:127.0.0.1:8100 -L 8101:127.0.0.1:8101 cybros@192.168.10.254`
and use `localhost:8100` — the camera needs a secure context, which `localhost`
provides and the raw IP does not.

## What is installed outside git

### conda envs (`~/avatar/miniconda` -> `~/miniforge3`)

| env | python | torch | notes |
|---|---|---|---|
| `chatterbox` | 3.11 | 2.7.1+cu128 | Chatterbox TTS + faster-whisper |
| `flashhead` | 3.10 | 2.7.1+cu128 | SoulX-FlashHead render worker |

Both must be `+cu128`. The card is Blackwell, compute capability 12.0
(`sm_120`), and cu124 builds carry no kernels for it — PyTorch fails with
`no kernel image is available for execution on the device`. The chatterbox env
originally had 2.6.0+cu124 because `pip install -e .` on the chatterbox clone
reinstates its own `torch==2.6.0` pin if the sed that relaxes it does not take.

`chatterbox`'s `site-packages/nvidia` is a **symlink** to `flashhead`'s, so both
share one cu128 CUDA library set (the cu124 originals are at
`nvidia.cu124.bak`). The `nvidia-*-cu12` wheels are python-version agnostic, so
sharing them across 3.10 and 3.11 is safe.

`onnxruntime` must be **1.32.0 or newer**. 1.16.3 ships a `.so` that requests an
executable stack, which this kernel refuses:
`cannot enable executable stack as shared object requires: Invalid argument`.
faster-whisper catches that ImportError and reports
`Applying the VAD filter requires the onnxruntime package`, which is misleading
— the package is installed, it just cannot load.

`avatar/start_avatar_box.sh` puts cuDNN and cuBLAS on the app's
`LD_LIBRARY_PATH`. Without it CTranslate2 aborts the whole process on the first
transcription (`Unable to load any of {libcudnn_cnn.so.9...}`), which presents
as the speech service disappearing mid-exam. Keep it scoped to the app launch:
exporting it globally points FlashHead at the wrong cuDNN and breaks rendering.

### Model weights

| what | where |
|---|---|
| Chatterbox | `~/.cache/huggingface/hub/models--ResembleAI--chatterbox/snapshots/5bb1f6ee.../` |
| faster-whisper small | `~/avatar/faster-whisper-small/` |
| SoulX-FlashHead | `~/avatar/SoulX-FlashHead/` (~7.7 GB) |
| YuNet + SFace | `repo/models/*.onnx` (gitignored) |
| qwen3:4b-instruct | podman volume `cis-484-capstone-ai-proctor_ollama_models`, mounted at `/root/.ollama` in the `ollama` container |

Copying the HF cache between machines needs `rsync -aLP`, not `-aP`: hf_xet
stores large blobs outside the model tree, so `-a` copies dangling symlinks and
the transfer "succeeds" having moved a few MB.

### The `vendor/` mount

`repo/vendor/` holds opencv-contrib-python-headless 4.14.0.94 (abi3) and numpy
2.5.5 (cp312), extracted from wheels and mounted into the backend at
`/opt/py-extra` via `PYTHONPATH`.

This is a workaround. The backend image was built **2026-11-11** and the face
verification feature landed **2026-11-12** in `b15f807`, the commit that added
opencv to `requirements.txt`. So the running container has no `cv2` at all, and
the box cannot rebuild because `pip install -r requirements.txt` needs PyPI.

**The real fix** is for someone with internet to build the backend image and
`podman save` it to a tarball kept with the other air-gap transfers, so the box
can `podman load` a current image. Until then, anyone who rebuilds from the
Dockerfile on this box gets a container that cannot do face checks.

## Traps

- **`scripts/developer_start.py` does not work here.** `check_docker_engine()`
  runs `docker info --format {{.OSType}}` and errors out; there is no `docker`
  binary, only rootless podman with a compose shim. Use `podman compose`
  directly. This is also why `.developer-settings.json` never exists.
- **`.env` needs `DEVELOPER_`-prefixed names.** The unprefixed `POSTGRES_*` /
  `DATABASE_URL` entries belong to the team's `docker-compose.yml` stack and
  point at `examdb`; `compose.developer.yaml` uses `oralexam_developer`.
  Mirroring the unprefixed values into the prefixed names points the backend at
  a database that does not exist in that volume.
- **`DEVELOPER_POSTGRES_PASSWORD` must match the existing volume.** Postgres
  only applies it when it initialises its data directory, so a freshly
  generated password produces a healthy `db` container and an authentication
  failure in the backend.
- **podman-compose splits `CMD` healthcheck arrays on whitespace.** The backend
  healthcheck ran `python -c "import"` and reported unhealthy forever against a
  perfectly healthy app. Use `CMD-SHELL`.
- **Rootless containers stop when the last login session ends** (lingering is
  off). Not damage — just restart them.
- **Containers reach host services via `host.containers.internal`**, not
  `127.0.0.1` and not the host's LAN address. This is why the avatar binds
  `HOST=192.168.10.254` rather than loopback.
- **`EXAM_VIDEO_RETENTION_UNTIL` expires.** When it does, the recording notice
  returns a 503 reading "An administrator must configure a valid recording
  retention deadline."
- **Do not stop other teams' containers.** `podman ps -a` lists several that
  are not ours.

## Known broken

- The student environment-preview screen appears even when the professor has
  fixed the background, on the same page that says the professor has fixed it.
- The avatar frame resizes when it starts speaking: the static photo and the
  video stage have different sizing rules.
