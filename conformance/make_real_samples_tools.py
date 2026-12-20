#!/usr/bin/env python3
"""Writes sample files for the gallery definitions in samples/gallery/<dir>/<name>/
with the command line tools that write the formats in the world (msgfmt, dtc,
mkimage, cc65, xar, zck, sfdisk, mkfs.vfat, cryptsetup, gpg, ffmpeg, ...), so
that each file is what that tool wrote and not something built to fit doe.
`make_real_samples.py` does the same for the first formats, and
`make_real_samples_libs.py` with Python libraries. The plan for the rest is
real_files_plan.tsv.

    python3 conformance/make_real_samples_tools.py [FORMAT...]

Needs the tools on the PATH (a Debian or Ubuntu has them as packages: gettext,
device-tree-compiler, u-boot-tools, cc65, zmakebas, xar, zchunk,
android-sdk-libsparse-utils, mkbootimg, fdisk, parted, dosfstools, mtools,
cryptsetup-bin, efitools, openssl, gnupg, msitools, xfonts-base,
binutils-mingw-w64-x86-64, php-cli, zisofs-tools, e2fsprogs) and, in the
Python of the script, `mar` and `imageio-ffmpeg` (or `ffmpeg` on the PATH),
`dbf`, `pyshp`, `websockets` and `scapy`. A format whose tool is missing is
skipped, with a message. The files are committed, so this only has to be run to
change them. Each file is at most 64 KiB and has nothing in it that has a
licence: the contents are the words in this script.
"""

import gzip
import hashlib
import os
import re
import shutil
import ssl
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent / "samples" / "gallery"
# real files that the gallery's definition cannot read but a type of the library does
WITHOUT_REFERENCE = Path(__file__).resolve().parent / "samples_without_reference"
LIMIT = 64 * 1024
made = []
skipped = []


def put(path, sample, data, root=None, limit=LIMIT):
    data = bytes(data)
    assert 0 < len(data) <= limit, f"{path}/{sample} is {len(data)} bytes"
    directory = (root or ROOT) / path
    directory.mkdir(parents=True, exist_ok=True)
    (directory / f"{sample}.bin").write_bytes(data)
    if path not in made:
        made.append(path)


def run(command, **kwargs):
    kwargs.setdefault("capture_output", True)
    # the tools that put the date in the file put this one (running the script again gives the same bytes for them)
    kwargs["env"] = {"SOURCE_DATE_EPOCH": "1700000000", **(kwargs.get("env") or os.environ)}
    return subprocess.run(command, check=True, **kwargs).stdout


def need(tool):
    if shutil.which(tool) is None:
        raise Missing(tool)


class Missing(Exception):
    pass


TEXT = ("decoder of everything reads binary files described by schemas. " * 40).encode()
BYTES = bytes((i * 37 + i // 7) % 256 for i in range(3000))


# ── gettext ──────────────────────────────────────────────────────────────────
def make_gettext():
    need("msgfmt")
    po = (
        'msgid ""\nmsgstr ""\n"Project-Id-Version: doe 1\\n"\n"Language: sv\\n"\n"Content-Type: text/plain; charset=UTF-8\\n"\n'
        '"Plural-Forms: nplurals=2; plural=(n != 1);\\n"\n\n'
        'msgid "decoder"\nmsgstr "avkodare"\n\nmsgid "everything"\nmsgstr "allt"\n\n'
        'msgctxt "menu"\nmsgid "open"\nmsgstr "öppna"\n\n'
        'msgid "one file"\nmsgid_plural "%d files"\nmsgstr[0] "en fil"\nmsgstr[1] "%d filer"\n'
    )
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "x.po").write_text(po, encoding="utf-8")
        run(["msgfmt", "-o", str(Path(tmp) / "x.mo"), str(Path(tmp) / "x.po")])
        put("database/gettext_mo", "msgfmt_plural", (Path(tmp) / "x.mo").read_bytes())


# ── device tree ──────────────────────────────────────────────────────────────
def make_dtb():
    need("dtc")
    dts = """/dts-v1/;
/ {
    compatible = "doe,sample";
    #address-cells = <1>;
    #size-cells = <1>;
    model = "Doe sample board";
    chosen { bootargs = "console=ttyS0,115200"; };
    cpus { #address-cells = <1>; #size-cells = <0>;
        cpu@0 { device_type = "cpu"; reg = <0>; compatible = "arm,cortex-a9"; };
        cpu@1 { device_type = "cpu"; reg = <1>; compatible = "arm,cortex-a9"; }; };
    memory@80000000 { device_type = "memory"; reg = <0x80000000 0x10000000>; };
    uart0: serial@1000 { compatible = "ns16550a"; reg = <0x1000 0x100>; interrupts = <5 1>; status = "okay"; };
    flags { enabled; table = <1 2 3 0xdeadbeef>; bytes = [00 11 22 33]; names = "a", "b", "c"; link = <&uart0>; };
};
"""
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "x.dts").write_text(dts)
        run(["dtc", "-I", "dts", "-O", "dtb", "-o", str(Path(tmp) / "x.dtb"), str(Path(tmp) / "x.dts")])
        put("hardware/dtb", "dtc_board", (Path(tmp) / "x.dtb").read_bytes())
        run(["dtc", "-I", "dts", "-O", "dtb", "-@", "-o", str(Path(tmp) / "y.dtb"), str(Path(tmp) / "x.dts")])
        put("hardware/dtb", "dtc_board_symbols", (Path(tmp) / "y.dtb").read_bytes())


# ── U-Boot ───────────────────────────────────────────────────────────────────
def make_uimage():
    need("mkimage")
    with tempfile.TemporaryDirectory() as tmp:
        data = Path(tmp) / "data"
        data.write_bytes(TEXT[:1500])
        for name, args in [
            ("arm_linux_kernel", ["-A", "arm", "-O", "linux", "-T", "kernel", "-C", "none", "-a", "0x80008000", "-e", "0x80008000"]),
            ("mips_ramdisk", ["-A", "mips", "-O", "linux", "-T", "ramdisk", "-C", "none", "-a", "0", "-e", "0"]),
        ]:
            image = Path(tmp) / f"{name}.uimg"
            run(["mkimage", *args, "-n", "doe sample", "-d", str(data), str(image)])
            put("firmware/uimage", f"mkimage_{name}", image.read_bytes())


# ── cc65: NES, 6502 ──────────────────────────────────────────────────────────
ASM_6502 = """
.export _main
@HEADER@
.segment "CODE"
_main:
    ldx #$00
loop:
    lda table,x
    clc
    adc #$01
    sta $0200,x
    inx
    cpx #$08
    bne loop
    lda #$80
    bit $2002
    bpl done
    jsr sub
    jmp (vector)
sub:
    pha
    php
    asl a
    rol a
    lsr a
    ror a
    plp
    pla
    rts
done:
    brk
    nop
    rti
vector: .word _main
table:  .byte 1,2,3,4,5,6,7,8
"""


HEADER_NES = '.segment "HEADER"\n.byte "NES", $1A, 2, 1, 0, 0\n'


def make_cc65():
    need("cl65")
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "x.s"
        source.write_text(ASM_6502.replace("@HEADER@", HEADER_NES))
        out = Path(tmp) / "x.nes"
        run(["cl65", "-t", "nes", "-o", str(out), str(source)])
        put("firmware/ines", "cl65_nrom", out.read_bytes())
        raw = Path(tmp) / "x.bin"
        source.write_text(ASM_6502.replace("@HEADER@", ""))
        run(["cl65", "-t", "none", "-o", str(raw), str(source)])
        put("machine_code/code_6502", "cl65_program", raw.read_bytes())


# ── ZX Spectrum ──────────────────────────────────────────────────────────────
def make_tap():
    need("zmakebas")
    basic = '10 REM doe sample\n20 LET a=1\n30 FOR i=1 TO 10\n40 PRINT i;" ";a*i\n50 NEXT i\n60 PAUSE 0\n'
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "x.bas").write_text(basic)
        run(["zmakebas", "-n", "doe", "-a", "10", "-o", str(Path(tmp) / "x.tap"), str(Path(tmp) / "x.bas")])
        put("filesystem/zx_spectrum_tap", "zmakebas_program", (Path(tmp) / "x.tap").read_bytes())


# ── archives ─────────────────────────────────────────────────────────────────
def make_xar():
    need("xar")
    with tempfile.TemporaryDirectory() as tmp:
        tree = Path(tmp) / "tree"
        (tree / "dir").mkdir(parents=True)
        (tree / "a.txt").write_bytes(TEXT[:300])
        (tree / "dir" / "b.bin").write_bytes(BYTES[:500])
        for name, args in [("gzip", []), ("none", ["--compression=none"])]:
            out = Path(tmp) / f"{name}.xar"
            run(["xar", "-c", "-f", str(out), *args, "a.txt", "dir"], cwd=tree)
            put("archive/xar", f"xar_{name}", out.read_bytes())


def make_zchunk():
    need("zck")
    with tempfile.TemporaryDirectory() as tmp:
        data = Path(tmp) / "data"
        data.write_bytes(TEXT[:2000] + BYTES + TEXT[:1500])
        run(["zck", "-o", str(Path(tmp) / "x.zck"), str(data)], cwd=tmp)
        put("archive/zchunk", "zck_small", (Path(tmp) / "x.zck").read_bytes())


def make_zisofs():
    need("mkzftree")
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "in"
        source.mkdir()
        (source / "data").write_bytes(TEXT)
        out = Path(tmp) / "out"
        run(["mkzftree", "-z", "9", str(source), str(out)])
        put("archive/zisofs", "mkzftree_text", (out / "data").read_bytes())


def make_mar():
    # Mozilla's own tool (modules/libmar of mozilla-central, MPL-2.0), built without signing and with a stand-in for CityHash
    # (only the lookups of the reader use it, not the creation): MAR_SRC is a checkout of modules/libmar
    source = os.environ.get("MAR_SRC")
    if not source or not Path(source, "tool", "mar.c").is_file():
        raise Missing("MAR_SRC (a checkout of modules/libmar of mozilla-central, e.g. git clone --depth 1 --filter=blob:none --sparse https://github.com/mozilla/gecko-dev; git sparse-checkout set modules/libmar)")
    need("gcc")
    source = Path(source)
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "city.h").write_text(
            "#include <stdint.h>\n#include <stddef.h>\n"
            "static inline uint64_t CityHash64(const char *s, size_t n){uint64_t h=5381;while(n--)h=h*33+(unsigned char)*s++;return h;}\n"
        )
        exe = Path(tmp) / "mar"
        run(["gcc", "-DNO_SIGN_VERIFY", "-DXP_UNIX", '-DMOZ_APP_VERSION="1"', '-DMAR_CHANNEL_ID="x"', f"-I{tmp}", f"-I{source / 'src'}", "-o", str(exe),
             *(str(source / name) for name in ("tool/mar.c", "src/mar_create.c", "src/mar_extract.c", "src/mar_read.c"))])
        (Path(tmp) / "a.txt").write_bytes(TEXT[:400])
        (Path(tmp) / "b.bin").write_bytes(BYTES[:700])
        (Path(tmp) / "dir").mkdir()
        (Path(tmp) / "dir" / "c.txt").write_bytes(b"hello mar\n")
        for sample, extra in (("mozilla_product", ["-V", "1.0", "-H", "doe"]), ("mozilla_product_2", ["-V", "2.0", "-H", "second-channel"])):
            out = Path(tmp) / f"{sample}.mar"
            run([str(exe), *extra, "-c", str(out), "a.txt", "b.bin", "dir/c.txt"], cwd=tmp)
            put("fixed_mozilla_mar", sample, out.read_bytes(), ROOT.parent)



def make_android():
    with tempfile.TemporaryDirectory() as tmp:
        kernel = Path(tmp) / "kernel"
        kernel.write_bytes(BYTES[:2000])
        ramdisk = Path(tmp) / "ramdisk"
        ramdisk.write_bytes(TEXT[:1000])
        if shutil.which("mkbootimg"):
            dtb = Path(tmp) / "x.dtb"
            (Path(tmp) / "x.dts").write_text('/dts-v1/;\n/ { model = "doe"; };\n')
            run(["dtc", "-I", "dts", "-O", "dtb", "-o", str(dtb), str(Path(tmp) / "x.dts")])
            for version in (0, 1, 2):
                out = Path(tmp) / f"boot{version}.img"
                extra = ["--dtb", str(dtb)] if version == 2 else []
                run(["mkbootimg", "--kernel", str(kernel), "--ramdisk", str(ramdisk), "--cmdline", "console=ttyS0", "--header_version", str(version), *extra, "-o", str(out)])
                put("archive/android_img", f"mkbootimg_v{version}", out.read_bytes())
        else:
            skipped.append("mkbootimg")
        if shutil.which("img2simg") and shutil.which("mke2fs"):
            tree = Path(tmp) / "tree"
            tree.mkdir()
            (tree / "hello.txt").write_text("hello\n")
            raw = Path(tmp) / "ext4.img"
            run(["mke2fs", "-q", "-t", "ext4", "-d", str(tree), str(raw), "1M"])
            out = Path(tmp) / "x.simg"
            run(["img2simg", str(raw), str(out)])
            put("archive/android_sparse", "img2simg_ext4", out.read_bytes())
        else:
            skipped.append("img2simg")


# ── disks ────────────────────────────────────────────────────────────────────
def make_partition_tables():
    need("sfdisk")
    with tempfile.TemporaryDirectory() as tmp:
        mbr = Path(tmp) / "mbr.img"
        mbr.write_bytes(bytes(64 * 1024))
        run(["sfdisk", "--label", "dos", str(mbr)], input=b"label: dos\nlabel-id: 0xd0e0d0e0\nunit: sectors\nstart=8, size=40, type=83\nstart=48, size=40, type=82\nstart=88, size=32, type=b, bootable\n")
        put("filesystem/mbr_partition_table", "sfdisk_three", mbr.read_bytes()[:512])
        gpt = Path(tmp) / "gpt.img"
        gpt.write_bytes(bytes(64 * 1024))
        run(
            ["sfdisk", "--label", "gpt", str(gpt)],
            input=b"label: gpt\nlabel-id: 11111111-2222-3333-4444-555555555555\nfirst-lba: 40\nstart=40, size=40, name=data\nstart=80, size=14, name=boot, type=C12A7328-F81F-11D2-BA4B-00A0C93EC93B\n",
        )
        put("filesystem/gpt_partition_table", "sfdisk_two", gpt.read_bytes())
        # (the data of an entry over 64 KiB, 128 sectors, would be a blob of the engine, which the reference output cannot be compared with: the partitions and the free space are smaller)
        # parted does not make a map in a disk under about 100 KiB, and the definition reads the data of every entry (the free
        # space too), so a sample is the whole disk: 128 KiB, a little over the limit of a sample
        env = {**os.environ, "PATH": os.environ["PATH"] + ":/usr/sbin:/sbin"}
        if shutil.which("parted", path=env["PATH"]) is None:
            skipped.append("parted")
            return
        for sample, parts in (("parted_one", [("hfs", "64s", "170s")]), ("parted_two", [("hfs", "64s", "100s"), ("ext2", "128s", "200s")])):
            apm = Path(tmp) / f"{sample}.img"
            apm.write_bytes(bytes(128 * 1024))
            command = ["parted", "-s", str(apm), "mklabel", "mac"]
            for kind, start, end in parts:
                command += ["mkpart", "primary", kind, start, end]
            run(command, env=env)
            put("filesystem/apm_partition_table", sample, apm.read_bytes(), limit=128 * 1024)


def make_pak():
    # qpakman (GPL-2.0, github.com/bunder/qpakman), built here: QPAKMAN_SRC is a checkout; it needs g++ and libpng-dev
    source = os.environ.get("QPAKMAN_SRC")
    if not source or not Path(source, "pakfile.cc").is_file():
        raise Missing("QPAKMAN_SRC (a checkout of github.com/bunder/qpakman; g++ and libpng-dev)")
    need("g++")
    with tempfile.TemporaryDirectory() as tmp:
        exe = Path(tmp) / "qpakman"
        run(["g++", "-O1", "-DUNIX", "-fno-rtti", "-o", str(exe), *map(str, sorted(Path(source).glob("*.cc"))), "-lm", "-lpng"])
        tree = Path(tmp) / "tree"
        (tree / "maps").mkdir(parents=True)
        (tree / "progs").mkdir()
        (tree / "readme.txt").write_bytes(b"hello pak\n")
        (tree / "maps" / "start.txt").write_bytes(TEXT[:300])
        (tree / "maps" / "e1m1.ent").write_bytes(b'{\n"classname" "worldspawn"\n}\n')
        (tree / "progs" / "data.bin").write_bytes(BYTES[:2000])
        for sample, files in (("qpakman_four_files", ["readme.txt", "maps/start.txt", "maps/e1m1.ent", "progs/data.bin"]), ("qpakman_one_file", ["progs/data.bin"])):
            out = Path(tmp) / f"{sample}.pak"
            run([str(exe), "-r", *files, "-o", str(out)], cwd=tree)
            put("game/quake_pak", sample, out.read_bytes())


def make_journal():
    # systemd-journal-remote sizes the hash tables of the file from the filesystem it writes to (a tenth of it, an eighth of
    # that), so a small tmpfs, mounted in a user namespace (no root), gives a table of 32752 bytes instead of 176128; the file
    # is preallocated to 512 KiB, and what follows the last object (zeros) is cut. Not in ALL: the IDs of the file are random
    exe = Path("/usr/lib/systemd/systemd-journal-remote")
    if not exe.is_file() or shutil.which("unshare") is None:
        raise Missing("systemd-journal-remote and unshare")
    entries = b""
    for number, message in enumerate((b"first message", b"second message", b"third message")):
        stamp = 1700000000000000 + number * 1000000
        entries += (
            f"__REALTIME_TIMESTAMP={stamp}\n__MONOTONIC_TIMESTAMP={stamp // 1000}\n_BOOT_ID=0123456789abcdef0123456789abcdef\n"
            "PRIORITY=6\nSYSLOG_IDENTIFIER=doe\n"
        ).encode() + b"MESSAGE=" + message + b"\n\n"
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "in.export").write_bytes(entries)
        run(["unshare", "-Urm", "sh", "-c", f"mkdir m && mount -t tmpfs -o size=2m tmpfs m && {exe} -o m/x.journal - < in.export && cp m/x.journal out.journal"], cwd=tmp)
        data = (Path(tmp) / "out.journal").read_bytes()
        data = data[: (len(data.rstrip(b"\0")) + 7) // 8 * 8]
        # the machine ID (offset 40) is the one of the computer: a fixed one, so that it is not published
        put("log/systemd_journal", "journal_remote_three", data[:40] + bytes.fromhex("00112233445566778899aabbccddeeff") + data[56:])


def make_cramfs():
    # mkcramfs of cramfs-tools (GPL-2.0, github.com/npitre/cramfs-tools; Debian 13 has no mkfs.cramfs), built here: CRAMFS_SRC is a
    # checkout; it needs gcc and zlib1g-dev
    source = os.environ.get("CRAMFS_SRC")
    if not source or not Path(source, "mkcramfs.c").is_file():
        raise Missing("CRAMFS_SRC (a checkout of github.com/npitre/cramfs-tools; gcc and zlib1g-dev)")
    need("gcc")
    with tempfile.TemporaryDirectory() as tmp:
        exe = Path(tmp) / "mkcramfs"
        run(["gcc", "-O2", "-I" + source, "-o", str(exe), str(Path(source) / "mkcramfs.c"), "-lz"])
        tree = Path(tmp) / "tree"
        (tree / "dir").mkdir(parents=True)
        (tree / "a.txt").write_bytes(b"hello cramfs\n")
        (tree / "dir" / "big.txt").write_bytes(TEXT[:6000])
        (tree / "dir" / "data.bin").write_bytes(BYTES[:700])
        os.symlink("a.txt", tree / "link")
        out = Path(tmp) / "x.cramfs"
        run([str(exe), "-n", "doe", str(tree), str(out)])
        put("fixed_cramfs", "mkcramfs_tree", out.read_bytes(), ROOT.parent)
        empty = Path(tmp) / "empty"
        empty.mkdir()
        run([str(exe), str(empty), str(Path(tmp) / "e.cramfs")])
        put("filesystem/cramfs", "mkcramfs_empty", (Path(tmp) / "e.cramfs").read_bytes())


PYC_SOURCES = {
    "hello": 'print "hello doe"\n',
    "function": 'def add(a, b):\n    return a + b\n\nx = add(1, 2)\n',
    "class_loop": 'class Counter(object):\n    def __init__(self):\n        self.n = 0\n\n    def bump(self):\n        self.n += 1\n\nc = Counter()\nfor i in range(3):\n    c.bump()\nname = "doe"\n',
}


def make_pyc():
    # a Python 2.7 (not in Debian 13): PYTHON27 is the interpreter, built from the source of python.org (./configure && make)
    exe = os.environ.get("PYTHON27")
    if not exe or not Path(exe).is_file():
        raise Missing("PYTHON27 (a Python 2.7 interpreter, built from Python-2.7.18.tgz of python.org)")
    with tempfile.TemporaryDirectory() as tmp:
        for sample, source in PYC_SOURCES.items():
            path = Path(tmp) / f"{sample}.py"
            path.write_text(source)
            os.utime(path, (1700000000, 1700000000))  # the time stamp of the source is in the file
            run([exe, "-m", "py_compile", path.name], cwd=tmp)  # a relative name: the name of the file is in the code object
            put("executable/python_pyc_27", f"python27_{sample}", (Path(tmp) / f"{sample}.pyc").read_bytes())


def make_vmdk():
    # sparse disks of 1 MiB with nothing written; qemu-img puts a random content ID in the descriptor, which is fixed
    # here so that the same bytes come out each time. The definition of the gallery reads a grain of 64 KiB at the
    # grain directory, past the limit of a sample (#278): fixed_vmware_vmdk is the corrected definition.
    need("qemu-img")
    with tempfile.TemporaryDirectory() as tmp:
        for subformat, sample in (("monolithicSparse", "qemu_img_monolithic_sparse"), ("streamOptimized", "qemu_img_stream_optimized")):
            run(["qemu-img", "create", "-q", "-f", "vmdk", "-o", f"subformat={subformat}", "doe.vmdk", "1M"], cwd=tmp)
            data = (Path(tmp) / "doe.vmdk").read_bytes()
            start, size = (512 * n for n in struct.unpack_from("<qq", data, 28))  # the sectors of the descriptor
            descriptor = re.sub(rb"\nCID=[0-9a-f]{1,8}\n", b"\nCID=d0e0d0e0\n", data[start : start + size], count=1)
            data = data[:start] + descriptor[:size].ljust(size, b"\0") + data[start + size :]
            put("fixed_vmware_vmdk", sample, data, ROOT.parent)
            (Path(tmp) / "doe.vmdk").unlink()


def make_vfat():
    # mkfs.fat is in /usr/sbin, which a user may not have in the PATH. The gallery's definition cannot read the free
    # entries of the root directory (all zeros, a date of 0) or the entries of a long name (#278): fixed_vfat does.
    os.environ["PATH"] += os.pathsep + "/usr/sbin" + os.pathsep + "/sbin"
    need("mkfs.vfat")
    need("mcopy")
    with tempfile.TemporaryDirectory() as tmp:
        image = Path(tmp) / "x.img"
        run(["mkfs.vfat", "-C", "-F", "12", "-n", "DOE", "-s", "1", "-r", "16", "-f", "1", str(image), "48"])
        (Path(tmp) / "hello_long_name.txt").write_text("Hello, FAT.\n")
        (Path(tmp) / "DATA.TXT").write_text("short names\n")
        run(["mcopy", "-i", str(image), str(Path(tmp) / "hello_long_name.txt"), str(Path(tmp) / "DATA.TXT"), "::"])
        put("fixed_vfat", "mkfs_fat12", image.read_bytes(), ROOT.parent)


def make_lzh():
    need("lha")
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        (folder / "hello.txt").write_text("Hello, LHA.\n")
        (folder / "data.bin").write_bytes(bytes(range(40)))
        for name in ("hello.txt", "data.bin"):
            os.utime(folder / name, (1_715_953_515, 1_715_953_515))  # the time goes in the archive: the same one every time
        run(["lha", "a0", "x.lzh", "hello.txt", "data.bin"], cwd=tmp, env={**os.environ, "TZ": "UTC"})
        put("archive/lzh", "lha_two_files", (folder / "x.lzh").read_bytes())


def make_rar():
    # RAR 4 (the only version that the gallery's definition reads) is written by RAR 6.x with -ma4; RAR 7 writes RAR 5 only.
    # The program is `rar` on the PATH, or the one that the environment variable RAR names.
    rar = os.environ.get("RAR", "rar")
    if shutil.which(rar) is None:
        raise Missing(rar)
    if b"RAR 7" in subprocess.run([rar], capture_output=True).stdout:
        raise Missing("a RAR older than 7 (RAR 7 cannot write RAR 4): set RAR to its path")
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        (folder / "hello.txt").write_text("Hello, RAR.\n")
        (folder / "data.bin").write_bytes(bytes(range(64)))
        for name in ("hello.txt", "data.bin"):
            os.utime(folder / name, (1_715_953_515, 1_715_953_515))  # the time goes in the archive: the same one every time
        # stored (-m0), no paths (-ep), no extended times (-ts-: the definition does not read them)
        run([rar, "a", "-ma4", "-m0", "-ep", "-ts-", "-idq", "x.rar", "hello.txt", "data.bin"], cwd=tmp, env={**os.environ, "TZ": "UTC"})
        put("archive/rar", "rar_two_files", (folder / "x.rar").read_bytes())


RPM_SPEC = """Name: doe-sample
Version: 1.0
Release: 1
Summary: A sample package for doe
License: MIT
BuildArch: noarch

%description
A package made only to have a sample of the RPM format.

%install
mkdir -p %{buildroot}/usr/share/doe
printf 'Hello from an RPM.\\n' > %{buildroot}/usr/share/doe/hello.txt
printf 'doe sample package\\n' > %{buildroot}/usr/share/doe/README

%files
/usr/share/doe/hello.txt
/usr/share/doe/README
"""


def make_rpm():
    need("rpmbuild")
    with tempfile.TemporaryDirectory() as tmp:
        top = Path(tmp)
        (top / "SPECS").mkdir()
        (top / "SPECS" / "doe-sample.spec").write_text(RPM_SPEC)
        run(
            ["rpmbuild", "-bb", "--nodeps", "--define", f"_topdir {top}", "--define", "_buildhost doe-build",
             "--define", "use_source_date_epoch_as_buildtime 1", "--define", "build_mtime_policy clamp_to_source_date_epoch",
             str(top / "SPECS" / "doe-sample.spec")],
            env={**os.environ, "TZ": "UTC", "SOURCE_DATE_EPOCH": "1700000000"},
        )
        put("archive/rpm", "rpmbuild_noarch", next((top / "RPMS" / "noarch").glob("*.rpm")).read_bytes())


def make_iconv():
    need("iconv")
    # the same words as the files built by hand had: with iconv, the BOM is the one of the machine (little-endian on the machines
    # that run this), so the big-endian file of common/utf16_with_bom stays built by hand
    put("common/utf16_with_bom", "iconv_little_endian", run(["iconv", "-f", "UTF-8", "-t", "UTF-16"], input="Doe: caf\u00e9 \u20ac \U0001F600".encode()))
    # one, two, three and four bytes per code point
    put("common/utf8_string", "iconv_all_lengths", run(["iconv", "-f", "UTF-8", "-t", "UTF-8"], input="Aa\u00e9\u20ac\U0001F600 z".encode()))


JAVA_SOURCE = """public class Hello {
    int x;
    static final long BIG = 5L;
    static final float HALF = 1.5f;
    static final String WORD = "hello";

    public int get() {
        return x;
    }
}
"""


def make_java_class():
    need("javac")
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "Hello.java").write_text(JAVA_SOURCE)
        # class file version 52 (Java 8): newer versions use constants and attributes that the gallery's definition does not have
        run(["javac", "--release", "8", "-Xlint:-options", "Hello.java"], cwd=tmp)
        put("executable/java_class", "javac_hello", (Path(tmp) / "Hello.class").read_bytes())


def make_dex():
    # D8 from r8.jar (Google's Maven repository: com.android.tools:r8), named by the environment variable R8_JAR, run with the
    # java of the JDK that compiles the class
    need("javac")
    need("java")
    r8 = os.environ.get("R8_JAR")
    if not r8 or not Path(r8).is_file():
        raise Missing("r8.jar (set R8_JAR to its path)")
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "Hello.java").write_text(JAVA_SOURCE)
        run(["javac", "--release", "8", "-Xlint:-options", "Hello.java"], cwd=tmp)
        (Path(tmp) / "out").mkdir()
        # min-api 21: DEX version 035, which the gallery's definition reads
        run(["java", "-cp", r8, "com.android.tools.r8.D8", "--release", "--min-api", "21", "--output", "out", "Hello.class"], cwd=tmp)
        put("executable/dex", "d8_hello", (Path(tmp) / "out" / "classes.dex").read_bytes())


def make_luks():
    # cryptsetup lives in /usr/sbin. The definition reads the key material of all 8 slots (key bytes * 4000 stripes each)
    # and the payload at payload_offset (1 MiB), so a file is the whole header: 1 MiB, an exception to the limit of a sample
    # (it is random: the key material, and the master key; run it again only to replace the sample)
    env = {**os.environ, "PATH": os.environ["PATH"] + ":/usr/sbin:/sbin"}
    if shutil.which("cryptsetup", path=env["PATH"]) is None:
        raise Missing("cryptsetup")
    with tempfile.TemporaryDirectory() as tmp:
        key = Path(tmp) / "key"
        key.write_bytes(b"doe sample passphrase")
        image = Path(tmp) / "luks1.img"
        image.write_bytes(bytes(1024 * 1024))
        run(["cryptsetup", "luksFormat", "-q", "--type", "luks1", "--cipher", "aes-cbc-essiv:sha256", "--key-size", "128", "--hash", "sha1",
             "--pbkdf", "pbkdf2", "--pbkdf-force-iterations", "1000", "--key-file", str(key), str(image)], env=env)
        put("filesystem/luks", "cryptsetup_luks1_128", image.read_bytes(), limit=1024 * 1024)


# ── fonts, security ──────────────────────────────────────────────────────────
BDF_TINY = """STARTFONT 2.1
FONT -doe-tiny-medium-r-normal--8-80-75-75-c-80-iso10646-1
SIZE 8 75 75
FONTBOUNDINGBOX 4 8 0 0
STARTPROPERTIES 2
FONT_ASCENT 7
FONT_DESCENT 1
ENDPROPERTIES
CHARS 2
STARTCHAR A
ENCODING 65
SWIDTH 500 0
DWIDTH 4 0
BBX 4 8 0 0
BITMAP
60
90
90
F0
90
90
90
00
ENDCHAR
STARTCHAR B
ENCODING 66
SWIDTH 500 0
DWIDTH 4 0
BBX 4 8 0 0
BITMAP
E0
90
90
E0
90
90
E0
00
ENDCHAR
ENDFONT
"""


def make_pcf():
    need("bdftopcf")
    fonts = Path(os.environ.get("PCF_DIR", "/usr/share/fonts/X11/misc"))
    micro = fonts / "micro.pcf.gz"
    if not micro.is_file():
        raise Missing("xfonts-base (micro.pcf.gz of /usr/share/fonts/X11/misc)")
    # the micro font of X.Org's misc-fixed is in the public domain
    put("fixed_pcf_font", "xfonts_micro", gzip.decompress(micro.read_bytes()), ROOT.parent)
    with tempfile.TemporaryDirectory() as tmp:
        bdf = Path(tmp) / "tiny.bdf"
        bdf.write_text(BDF_TINY)
        # -M / -L pick the byte order of the bitmap data, -m / -l the bit order
        for sample, flags in (("bdftopcf_msb", ["-m", "-M"]), ("bdftopcf_lsb", ["-l", "-L"]), ("bdftopcf_mixed", ["-m", "-L"])):
            out = Path(tmp) / f"{sample}.pcf"
            run(["bdftopcf", *flags, "-o", str(out), str(bdf)])
            put("fixed_pcf_font", sample, out.read_bytes(), ROOT.parent)


def make_efi():
    need("cert-to-efi-sig-list")
    with tempfile.TemporaryDirectory() as tmp:
        key = Path(tmp) / "key.pem"
        cert = Path(tmp) / "cert.pem"
        run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", str(key), "-out", str(cert), "-days", "3650", "-subj", "/CN=doe sample/"])
        out = Path(tmp) / "x.esl"
        run(["cert-to-efi-sig-list", "-g", "11111111-2222-3333-4444-555555555555", str(cert), str(out)])
        put("security/efivar_signature_list", "efitools_x509", out.read_bytes(), WITHOUT_REFERENCE)
        # the file of an EFI variable in efivarfs has the 4 attribute bytes of the kernel before the lists (NON_VOLATILE,
        # BOOTSERVICE_ACCESS, RUNTIME_ACCESS, TIME_BASED_AUTHENTICATED_WRITE_ACCESS = 0x27), which the definition reads
        need("hash-to-efi-sig-list")
        attributes = struct.pack("<I", 0x27)
        hashed = Path(tmp) / "h.esl"
        # the Authenticode hash of a PE file (the one of the PE samples of mingw)
        run(["hash-to-efi-sig-list", str(ROOT / "executable" / "microsoft_pe" / "mingw_pe32.bin"), str(hashed)])
        put("security/efivar_signature_list", "efitools_x509_db", attributes + out.read_bytes())
        put("security/efivar_signature_list", "efitools_sha256_dbx", attributes + hashed.read_bytes())
        put("security/efivar_signature_list", "efitools_db_and_dbx", attributes + out.read_bytes() + hashed.read_bytes())


def make_cpio():
    need("cpio")
    with tempfile.TemporaryDirectory() as tmp:
        tree = Path(tmp) / "tree"
        (tree / "dir").mkdir(parents=True)
        (tree / "dir" / "a.txt").write_bytes(b"hello\n")
        (tree / "b").write_bytes(b"odd")
        os.symlink("a.txt", tree / "dir" / "link")
        for path in (tree / "dir" / "a.txt", tree / "b", tree / "dir", tree):
            os.utime(path, (1700000000, 1700000000))
        names = "\n".join(sorted(str(p.relative_to(tree)) for p in tree.rglob("*"))).encode() + b"\n"
        for sample, fmt in (("gnu_newc", "newc"), ("gnu_crc", "crc"), ("gnu_odc", "odc"), ("gnu_binary", "bin")):
            out = run(["cpio", "-o", "-H", fmt, "--quiet", "--reproducible", "-R", "0:0"], input=names, cwd=tree)
            put("archive/cpio", sample, out, WITHOUT_REFERENCE)


def make_lzma_alone():
    need("xz")
    for sample, preset in (("xz_preset6", "-6"), ("xz_preset0", "-0")):
        out = run(["xz", "--format=lzma", "-c", preset], input=TEXT)
        put("archive/lzma_alone", sample, out, WITHOUT_REFERENCE)


def make_lzip():
    need("lzip")
    # lzip shrinks the dictionary to the size of the data, so the input is 126 kB of the text (a member of about 180
    # bytes): the dictionary of 64 KiB, one of 100000 bytes (coded as 2^17 less three sixteenths of an eighth of it),
    # and two members joined as `cat` does (the second of other data and the smallest dictionary)
    big = TEXT * 50
    put("archive/lzip", "lzip_dict64k", run(["lzip", "-c", "-s", "64KiB"], input=big), WITHOUT_REFERENCE)
    put("archive/lzip", "lzip_dict100000", run(["lzip", "-c", "-s", "100000"], input=big), WITHOUT_REFERENCE)
    both = run(["lzip", "-c", "-9"], input=big) + run(["lzip", "-c", "-0"], input=BYTES)
    put("archive/lzip", "lzip_two_members", both, WITHOUT_REFERENCE)


def make_zlib_stream():
    need("git")
    # (each level gets other content: git does not write an object that it has) a loose object of a git repository is a zlib stream ("blob SIZE", a NUL and the content), whatever the level
    with tempfile.TemporaryDirectory() as tmp:
        run(["git", "init", "-q", tmp])
        for sample, level in (("git_blob", "-1"), ("git_blob_level1", "1"), ("git_blob_level9", "9")):
            oid = run(["git", "-C", tmp, "-c", f"core.looseCompression={level}", "hash-object", "-w", "--stdin"], input=level.encode() + TEXT).decode().strip()
            put("archive/zlib_stream", sample, (Path(tmp) / ".git" / "objects" / oid[:2] / oid[2:]).read_bytes(), WITHOUT_REFERENCE)


def make_snappy():
    try:
        import cramjam
    except ImportError:
        raise Missing("cramjam (pip install cramjam: the Rust snap crate)") from None
    # a chunk holds at most 64 KiB: the text fills the first, and the bytes of a hash chain, which do not compress, are
    # most of the second, which is then written as an uncompressed chunk
    noise = b"".join(hashlib.sha256(bytes([i])).digest() for i in range(100))[:3000]
    framed = bytes(cramjam.snappy.compress(TEXT * 26 + noise))
    put("archive/snappy", "cramjam_framed", framed, WITHOUT_REFERENCE)
    put("archive/snappy", "cramjam_framed_small", bytes(cramjam.snappy.compress(TEXT)), WITHOUT_REFERENCE)
    put("archive/snappy", "cramjam_raw_block", bytes(cramjam.snappy.compress_raw(TEXT)), WITHOUT_REFERENCE)
def make_compress_z():
    need("compress")
    # ncompress (or the compress of a BSD): the default 16 bits and 12 bits
    for sample, bits in (("ncompress_16bits", "16"), ("ncompress_12bits", "12")):
        out = run(["compress", "-b", bits, "-c"], input=TEXT)
        put("archive/compress_z", sample, out, WITHOUT_REFERENCE)


def make_lzop():
    need("lzop")
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "notes.txt"
        source.write_bytes(TEXT)
        os.utime(source, (1700000000, 1700000000))
        # the options pick the method, the level and the checksums of the blocks (-F: none); the name is the input's
        for sample, args in (
            ("lzop_default", ["-c", "-3"]),
            ("lzop_best_crc32", ["-c", "-9", "--crc32"]),
            ("lzop_fast_no_checksum", ["-c", "-1", "-F"]),
        ):
            out = run(["lzop", *args, str(source)])
            put("archive/lzop", sample, out, WITHOUT_REFERENCE)
        # two blocks: the input (302 kB of text, which compresses to a few kB) is bigger than the 256 KiB block of lzop
        big = Path(tmp) / "big.bin"
        big.write_bytes(TEXT * 120)
        put("archive/lzop", "lzop_two_blocks", run(["lzop", "-c", str(big)]), WITHOUT_REFERENCE)


def make_xz():
    need("xz")
    text = TEXT
    dest = "archive/xz"
    # the checks, one block; three blocks of 1 KiB (the single-threaded encoder writes no sizes in the block headers); two
    # threads (the sizes are in the headers); the delta and the x86 filters before LZMA2; two streams joined by `cat`
    for sample, args in (
        ("xz_default_crc64", []),
        ("xz_crc32", ["--check=crc32"]),
        ("xz_sha256", ["--check=sha256"]),
        ("xz_no_check", ["--check=none"]),
        ("xz_blocks", ["--check=crc32", "--block-size=1KiB"]),
        ("xz_threaded_blocks", ["-T2", "--block-size=1KiB", "--check=crc32"]),
        ("xz_delta", ["--delta=dist=2", "--lzma2=preset=0,dict=64KiB"]),
        ("xz_x86", ["--x86", "--lzma2=preset=1"]),
    ):
        put(dest, sample, run(["xz", "-c", *args], input=text), WITHOUT_REFERENCE)
    first = run(["xz", "-c", "--check=crc32"], input=text)
    second = run(["xz", "-c", "--check=crc64", "--block-size=1KiB"], input=BYTES * 2)
    put(dest, "xz_two_streams", first + second, WITHOUT_REFERENCE)
    put(dest, "xz_three_streams", first + second + first, WITHOUT_REFERENCE)


def make_zstd():
    need("zstd")
    dest = "archive/zstd"
    big = TEXT * 3
    for sample, args in (
        ("zstd_default", []),
        ("zstd_level19", ["-19"]),
        ("zstd_no_check", ["--no-check"]),
        ("zstd_fast", ["--fast=3"]),
        ("zstd_long_window", ["--long=20", "-19"]),
        ("zstd_small_blocks", ["-B1024", "-3"]),
    ):
        put(dest, sample, run(["zstd", "-q", "-c", *args], input=big), WITHOUT_REFERENCE)
    # a block that does not compress is stored raw (bytes of a hash chain); a run of one byte is one run-length block
    noise = b"".join(hashlib.sha256(bytes([i])).digest() for i in range(60))
    put(dest, "zstd_raw_block", run(["zstd", "-q", "-c"], input=noise), WITHOUT_REFERENCE)
    put(dest, "zstd_rle_block", run(["zstd", "-q", "-c"], input=b"\0" * 20000), WITHOUT_REFERENCE)
    first = run(["zstd", "-q", "-c"], input=TEXT)
    second = run(["zstd", "-q", "-c", "-19"], input=BYTES)
    put(dest, "zstd_two_frames", first + second, WITHOUT_REFERENCE)
    # a skippable frame between two data frames (what the application metadata of `zstd --seekable` tools looks like)
    skippable = b"\x5a\x2a\x4d\x18" + (11).to_bytes(4, "little") + b"application"
    put(dest, "zstd_skippable_between", first + skippable + second, WITHOUT_REFERENCE)


def make_lz4():
    need("lz4")
    dest = "archive/lz4"
    big = TEXT * 30
    for sample, args in (
        ("lz4_default", []),
        ("lz4_high", ["-9"]),
        ("lz4_block_checksum", ["-BX"]),
        ("lz4_dependent_blocks", ["-B4", "-BD"]),
        ("lz4_small_blocks", ["-B4"]),
        ("lz4_no_checksum", ["--no-frame-crc"]),
    ):
        put(dest, sample, run(["lz4", "-q", "-c", *args], input=big), WITHOUT_REFERENCE)
    put(dest, "lz4_legacy", run(["lz4", "-q", "-c", "-l"], input=big), WITHOUT_REFERENCE)
    first = run(["lz4", "-q", "-c"], input=TEXT)
    second = run(["lz4", "-q", "-c", "-l"], input=BYTES)
    skippable = b"\x51\x2a\x4d\x18" + (4).to_bytes(4, "little") + b"meta"
    put(dest, "lz4_three_kinds_of_frame", first + second + skippable + first, WITHOUT_REFERENCE)


def make_gzip():
    need("gzip")
    dest = "archive/gzip"
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "notes.txt"
        source.write_bytes(TEXT)
        os.utime(source, (1700000000, 1700000000))
        put(dest, "gzip_no_name", run(["gzip", "-n", "-c", str(source)]), WITHOUT_REFERENCE)
        put(dest, "gzip_name_and_time", run(["gzip", "-9", "-c", str(source)]), WITHOUT_REFERENCE)
        put(dest, "gzip_fastest", run(["gzip", "-1", "-n", "-c", str(source)]), WITHOUT_REFERENCE)
        first = run(["gzip", "-n", "-c"], input=TEXT)
        second = run(["gzip", "-c", "-9"], input=BYTES)
        put(dest, "gzip_two_members", first + second, WITHOUT_REFERENCE)


def make_bzip2():
    import bz2

    for sample, level, data in (("python_bz2_level1", 1, TEXT), ("python_bz2_level9", 9, TEXT), ("python_bz2_bytes", 5, BYTES)):
        put("archive/bzip2", sample, bz2.compress(data, level), WITHOUT_REFERENCE)


def make_brotli():
    try:
        import cramjam
    except ImportError:
        raise Missing("cramjam (pip install cramjam: the Rust brotli crate)") from None
    # the text at the lowest and at the highest quality, bytes that do not compress (a hash chain, so a quality-1 encoder
    # stores them in an uncompressed meta-block), and an empty input (just the stream header and the empty last meta-block)
    noise = b"".join(hashlib.sha256(bytes([i])).digest() for i in range(40))
    for sample, data, quality in (
        ("cramjam_text_q1", TEXT, 1),
        ("cramjam_text_q11", TEXT, 11),
        ("cramjam_noise_q1", noise, 1),
        ("cramjam_noise_q11", noise, 11),
        ("cramjam_empty", b"", 5),
    ):
        put("archive/brotli", sample, bytes(cramjam.brotli.compress(data, level=quality)), WITHOUT_REFERENCE)
    # a tar in a Brotli stream (a .tar.br): the file the payload of `brotli` is for
    tar = (Path(__file__).resolve().parent.parent / "types" / "samples" / "sample.tar").read_bytes()
    put("archive/brotli", "cramjam_tar", bytes(cramjam.brotli.compress(tar, level=9)), WITHOUT_REFERENCE)


def make_decoders():
    """Compressed text and a compressed tar in every format that `process:` decodes (#406), as the tools write them: the
    files the payload of `bzip2`, `xz`, `lzma` and `zstd` is for, and the streams of several members/frames in one."""
    import bz2

    need("xz")
    need("zstd")
    root = Path(__file__).resolve().parent.parent
    tar = (root / "types" / "samples" / "sample.tar").read_bytes()
    cpio = (root / "types" / "samples" / "sample.cpio").read_bytes()
    half = len(TEXT) // 2
    parts = (TEXT[:half], TEXT[half:])

    def xz(data, *args):
        return run(["xz", "-c", "-k", *args], input=data)

    def zstd(data, *args):
        return run(["zstd", "-q", "-c", *args], input=data)

    put("archive/bzip2", "python_bz2_text", bz2.compress(TEXT, 9), WITHOUT_REFERENCE)
    put("archive/bzip2", "python_bz2_tar", bz2.compress(tar, 9), WITHOUT_REFERENCE)
    put("archive/bzip2", "python_bz2_two_streams", b"".join(bz2.compress(p, 9) for p in parts), WITHOUT_REFERENCE)
    put("archive/xz", "xz_text", xz(TEXT, "-6"), WITHOUT_REFERENCE)
    put("archive/xz", "xz_tar", xz(tar, "-6"), WITHOUT_REFERENCE)
    put("archive/xz", "xz_two_streams_text", b"".join(xz(p, "-6") for p in parts), WITHOUT_REFERENCE)
    put("archive/lzma_alone", "xz_alone_text", xz(TEXT, "--format=lzma"), WITHOUT_REFERENCE)
    put("archive/lzma_alone", "xz_alone_tar", xz(tar, "--format=lzma"), WITHOUT_REFERENCE)
    put("archive/zstd", "zstd_text", zstd(TEXT, "-19"), WITHOUT_REFERENCE)
    put("archive/zstd", "zstd_tar", zstd(tar, "-19"), WITHOUT_REFERENCE)
    put("archive/bzip2", "python_bz2_cpio", bz2.compress(cpio, 9), WITHOUT_REFERENCE)
    put("archive/xz", "xz_cpio", xz(cpio, "-6"), WITHOUT_REFERENCE)
    put("archive/zstd", "zstd_cpio", zstd(cpio, "-19"), WITHOUT_REFERENCE)
    # a decompression bomb: 64 MiB of zeros in a few kilobytes (the limit of a test is a megabyte)
    zeros = bytes(64 * 1024 * 1024)
    put("archive/bzip2", "python_bz2_bomb", bz2.compress(zeros, 9), WITHOUT_REFERENCE)
    put("archive/xz", "xz_bomb", xz(zeros, "-9"), WITHOUT_REFERENCE)
    put("archive/lzma_alone", "xz_alone_bomb", xz(zeros, "--format=lzma", "-9"), WITHOUT_REFERENCE)
    put("archive/zstd", "zstd_bomb", zstd(zeros, "-19", "--long=27"), WITHOUT_REFERENCE)
    put("archive/zstd", "zstd_two_frames_text", b"".join(zstd(p, "-3") for p in parts), WITHOUT_REFERENCE)


def make_woff2():
    try:
        from fontTools.fontBuilder import FontBuilder
        from fontTools.pens.ttGlyphPen import TTGlyphPen
        import brotli  # noqa: F401  (fontTools writes WOFF 2 with it)
    except ImportError:
        raise Missing("fontTools and brotli (pip install fonttools brotli)") from None
    # a font of two glyphs with TrueType outlines, so that the tables glyf and loca are transformed, as the WOFF 2 of a
    # real font is; saved as WOFF 2 by fontTools (which compresses the tables with the Brotli of Google)
    def square(size):
        pen = TTGlyphPen(None)
        pen.moveTo((0, 0))
        pen.lineTo((0, size))
        pen.lineTo((size, size))
        pen.lineTo((size, 0))
        pen.closePath()
        return pen.glyph()

    builder = FontBuilder(1000, isTTF=True)
    builder.setupGlyphOrder([".notdef", "A"])
    builder.setupCharacterMap({65: "A"})
    builder.setupGlyf({".notdef": square(500), "A": square(600)})
    builder.setupHorizontalMetrics({".notdef": (600, 0), "A": (700, 0)})
    builder.setupHorizontalHeader(ascent=800, descent=-200)
    builder.setupNameTable({"familyName": "Doe Sample", "styleName": "Regular"})
    builder.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    builder.setupPost()
    builder.font.flavor = "woff2"
    builder.font.recalcTimestamp = False
    for table in ("head",):
        # fixed times, so that running the script again gives the same bytes
        builder.font[table].created = builder.font[table].modified = 3_786_825_600
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "doe.woff2"
        builder.save(str(out))
        put("font/woff2", "fonttools_square", out.read_bytes(), WITHOUT_REFERENCE)


def make_amoeba():
    # the C library of https://github.com/robobrobro/amoeba, compiled here from a checkout named by AMOEBA_SRC
    need("cc")
    src = os.environ.get("AMOEBA_SRC")
    if not src or not (Path(src) / "src" / "amoeba.c").exists():
        raise Missing("AMOEBA_SRC (a checkout of robobrobro/amoeba)")
    program = r"""
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include "amoeba.h"
int main(void) {
    struct amoeba *am = NULL;
    amoeba_alloc(&am);
    uint8_t b = 7, three[3] = {1, 2, 3}, five[5] = {9, 8, 7, 6, 5}, big[300];
    uint16_t w = 0x1234;
    uint32_t d = 0xdeadbeef;
    uint64_t q = 0x0102030405060708ULL;
    char name[] = "hello amoeba";
    for (int i = 0; i < 300; i++) big[i] = i;
    amoeba_add(&am, 1, &b, 1); amoeba_add(&am, 2, &w, 2); amoeba_add(&am, 3, &d, 4); amoeba_add(&am, 4, &q, 8);
    amoeba_add(&am, 5, three, 3); amoeba_add(&am, 6, five, 5); amoeba_add(&am, 7, name, strlen(name));
    amoeba_add(&am, 8, big, 300); amoeba_add(&am, 8191, NULL, 0);
    void *buf; size_t len;
    if (amoeba_encode(am, &buf, &len)) return 1;
    fwrite(buf, 1, len, stdout);
    return 0;
}
"""
    with tempfile.TemporaryDirectory() as tmp:
        c = Path(tmp) / "gen.c"
        c.write_text(program)
        exe = Path(tmp) / "gen"
        subprocess.run(["cc", "-I", f"{src}/include", "-I", f"{src}/src", str(c), f"{src}/src/amoeba.c",
                        f"{src}/src/crc32.c", "-o", str(exe)], check=True)
        data = subprocess.run([str(exe)], check=True, capture_output=True).stdout
    put("archive/amoeba", "c_library_every_type", data, WITHOUT_REFERENCE)


def make_gpg():
    need("gpg")
    with tempfile.TemporaryDirectory() as tmp:
        env = {**os.environ, "GNUPGHOME": tmp}
        agent = shutil.which("gpg-agent")
        if agent:
            Path(tmp, "gpg.conf").write_text("")
            Path(tmp, "gpg-agent.conf").write_text("allow-loopback-pinentry\n")
            Path(tmp, "gpg.conf").write_text(f"agent-program {agent}\n")
        os.chmod(tmp, 0o700)
        run(["gpg", "--batch", "--pinentry-mode", "loopback", "--passphrase", "", "--quick-gen-key", "Doe Sample <doe@example.org>", "rsa2048", "sign", "never"], env=env)
        put("security/openpgp_message", "gpg_public_key", run(["gpg", "--export"], env=env))
        run(["gpg", "--batch", "--pinentry-mode", "loopback", "--passphrase", "", "-o", str(Path(tmp) / "x.sig"), "--sign", "--compress-algo", "none", str(Path(tmp) / "x.sig")], env=env) if False else None
        (Path(tmp) / "msg").write_bytes(b"signed by doe\n")
        run(["gpg", "--batch", "--pinentry-mode", "loopback", "--passphrase", "", "--compress-algo", "none", "-o", str(Path(tmp) / "msg.gpg"), "--sign", str(Path(tmp) / "msg")], env=env)
        put("security/openpgp_message", "gpg_signed_message", (Path(tmp) / "msg.gpg").read_bytes())


def make_msi():
    need("msibuild")
    table = "Property\tValue\ns72\tl0\nProperty\tProperty\nProductName\tDoe sample\nManufacturer\tdoe\nProductVersion\t1.0.0\n"
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "Property.idt").write_text(table)
        out = Path(tmp) / "x.msi"
        run(["msibuild", str(out), "-i", str(Path(tmp) / "Property.idt")], cwd=tmp)
        put("serialization/microsoft_cfb", "msibuild_property", out.read_bytes())


def make_pe():
    # a console program of MinGW-w64, stripped and without the time stamp of the link, so the same bytes come out each time
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "hello.c").write_text('#include <stdio.h>\nint main(void) { puts("Hello, PE."); return 0; }\n')
        for compiler, sample in (("x86_64-w64-mingw32-gcc", "mingw_pe32_plus"), ("i686-w64-mingw32-gcc", "mingw_pe32")):
            need(compiler)
            run([compiler, "-O2", "-s", "-Wl,--no-insert-timestamp", "-o", "hello.exe", "hello.c"], cwd=tmp)
            put("executable/microsoft_pe", sample, (Path(tmp) / "hello.exe").read_bytes())


def make_windres():
    exe = shutil.which("x86_64-w64-mingw32-windres") or shutil.which("windres")
    if not exe:
        raise Missing("windres")
    rc = '#include <windows.h>\nSTRINGTABLE { 1, "doe" 2, "sample" }\n1 VERSIONINFO\nFILEVERSION 1,0,0,0\nBEGIN\n BLOCK "StringFileInfo"\n BEGIN\n  BLOCK "040904B0"\n  BEGIN\n   VALUE "FileDescription", "doe sample\\0"\n  END\n END\n BLOCK "VarFileInfo"\n BEGIN\n  VALUE "Translation", 0x409, 1200\n END\nEND\n'
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "x.rc").write_text(rc.replace("#include <windows.h>\n", "").replace("STRINGTABLE {", "STRINGTABLE\nBEGIN").replace('"sample" }', '"sample"\nEND'))
        out = Path(tmp) / "x.res"
        run([exe, "-O", "res", "-i", str(Path(tmp) / "x.rc"), "-o", str(out)])
        put("windows/windows_resource_file", "windres_strings_version", out.read_bytes())


# ── serialization ────────────────────────────────────────────────────────────
def make_php():
    exe = shutil.which("php") or shutil.which("php8.4") or shutil.which("php8.3")
    if not exe:
        raise Missing("php")
    code = 'echo serialize(["name"=>"doe","numbers"=>[1,2,3,70000,-5],"pi"=>3.25,"ok"=>true,"none"=>null,"nested"=>["a"=>["b"=>"c"]]]);'
    put("serialization/php_serialized_value", "php_array", run([exe, "-r", code]))
    code = 'class Sample { public $a = 1; protected $b = "two"; private $c = [3]; } echo serialize(new Sample);'
    put("serialization/php_serialized_value", "php_object", run([exe, "-r", code]))


RUBY_CODE = r"""
Point = Struct.new(:x, :y)
shared = "shared"
values = [nil, true, false, 0, 1, 122, 123, 255, 256, 70000, 1 << 24, (1 << 30) - 1, -1, -123, -124, -256, -257, -70000, -(1 << 30),
          1 << 40, -(1 << 70), "hello", :abc, :abc, { key: 1, "v" => [2, 3] }, Point.new(3, 4), []]
File.binwrite(ARGV[0], Marshal.dump(values))
record = { name: "doe", tags: [:a, :b, :a], binary: "\xff\x00".b, point: Point.new(shared, shared), again: shared, nested: { list: [[], [[]]] } }
File.binwrite(ARGV[1], Marshal.dump(record))
"""


def make_ruby():
    # Marshal.dump of Ruby itself, with symbols and strings that come twice (links), a struct, and the big numbers
    exe = shutil.which("ruby")
    if not exe:
        raise Missing("ruby")
    with tempfile.TemporaryDirectory() as tmp:
        run([exe, "-e", RUBY_CODE, str(Path(tmp) / "a"), str(Path(tmp) / "b")])
        put("serialization/ruby_marshal", "ruby_values", (Path(tmp) / "a").read_bytes())
        put("serialization/ruby_marshal", "ruby_record_with_links", (Path(tmp) / "b").read_bytes())


def make_dcx():
    # a DCX of ImageMagick: a PCX of true colour, then one of 8 colours; the definition looks for the palette of 256
    # colours at the end of the whole file, so the page with a palette is the last
    exe = shutil.which("convert") or shutil.which("magick")
    if not exe:
        raise Missing("convert")
    with tempfile.TemporaryDirectory() as tmp:
        run([exe, "-size", "16x8", "xc:white", "-fill", "red", "-draw", "circle 8,4 8,1", "-type", "truecolor", "a.pcx"], cwd=tmp)
        run([exe, "-size", "16x8", "gradient:red-blue", "-colors", "8", "b.pcx"], cwd=tmp)
        run([exe, "a.pcx", "b.pcx", "x.dcx"], cwd=tmp)
        put("image/pcx_dcx", "imagemagick_two_pages", (Path(tmp) / "x.dcx").read_bytes())


def make_netmon():
    # editcap of Wireshark converts a capture of two frames (the Ethernet frames of the gallery) to Network Monitor 2.x
    need("editcap")
    frames = [(ROOT / "network/ethernet_frame" / name).read_bytes() for name in ("tcp.bin", "udp.bin")]
    pcap = struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1)
    for number, frame in enumerate(frames):
        pcap += struct.pack("<IIII", 1700000000 + number, 250000 * (number + 1), len(frame), len(frame)) + frame
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "in.pcap").write_bytes(pcap)
        run(["editcap", "-F", "netmon2", "in.pcap", "x.cap"], cwd=tmp)
        put("network/microsoft_network_monitor_v2", "editcap_two_frames", (Path(tmp) / "x.cap").read_bytes())


def make_edid():
    # the EDID that QEMU gives to its virtual display (vendor RHT, "QEMU Monitor"), as the kernel shows it in /sys; a
    # base block of 128 bytes and an extension block of CTA-861
    for path in sorted(Path("/sys/class/drm").glob("*/edid")):
        try:
            data = path.read_bytes()
        except OSError:
            continue
        if data[8:10] == b"\x49\x14" and b"QEMU Monitor" in data:
            put("hardware/edid", "qemu_virtual_display", data)
            return
    raise Missing("a QEMU virtual display (an EDID in /sys/class/drm)")


def make_xwd():
    # xwd -root of Xvfb with a screen of 32x24, covered by the logo of xlogo in two colours, at depth 24 (true colour)
    # and depth 8 (a colour map of 256 entries)
    for tool in ("xvfb-run", "xwd", "xlogo"):
        need(tool)
    with tempfile.TemporaryDirectory() as tmp:
        for depth, sample in ((24, "xvfb_truecolor"), (8, "xvfb_pseudocolor")):
            script = f"xlogo -fg '#cc3300' -bg '#2255aa' -geometry 32x24+0+0 & pid=$!; sleep 2; xwd -root -silent > x{depth}.xwd; kill $pid"
            run(["xvfb-run", "-a", "-s", f"-screen 0 32x24x{depth}", "sh", "-c", script], cwd=tmp)
            put("image/xwd", sample, (Path(tmp) / f"x{depth}.xwd").read_bytes())


def make_nitf():
    # NITF 2.1 files of GDAL (gdal_translate -of NITF) of small images in PPM and PGM, with the dates fixed; the images
    # are JPEG compressed (IC=C3), since the definition reads the compression rate field (COMRAT) that a file of
    # uncompressed images (IC=NC) does not have
    exe = shutil.which("gdal_translate")
    if not exe:
        raise Missing("gdal_translate")
    rgb = b"P6\n16 8\n255\n" + b"".join(bytes((x * 16, y * 32, (x + y) * 8)) for y in range(8) for x in range(16))
    gray = b"P5\n16 8\n255\n" + bytes((x * 16 + y * 3) & 255 for y in range(8) for x in range(16))
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "rgb.ppm").write_bytes(rgb)
        (Path(tmp) / "gray.pgm").write_bytes(gray)
        for source, sample, options in (
            ("rgb.ppm", "gdal_jpeg_rgb", ["ICORDS=G", "IID1=doe rgb", "ONAME=doe"]),
            ("gray.pgm", "gdal_jpeg_gray_text", ["ICORDS=G", "IID1=doe gray", "TEXT=DATA_0=Hello, NITF.", "TEXT=HEADER_0=doe"]),
        ):
            command = [exe, "-q", "-of", "NITF", "-co", "IC=C3", "-co", "FDT=20240102030405", "-co", "IDATIM=20240102030405", "-co", "OSTAID=DOE", "-co", "FTITLE=doe sample"]
            for option in options:
                command += ["-co", option]
            run(command + [source, "x.ntf"], cwd=tmp)
            put("image/nitf", sample, (Path(tmp) / "x.ntf").read_bytes())
        # uncompressed images (IC=NC) have no COMRAT: read by formats/fixed_nitf
        for source, sample, options in (
            ("rgb.ppm", "gdal_uncompressed_rgb", ["ICORDS=G", "IID1=doe rgb"]),
            ("gray.pgm", "gdal_uncompressed_gray", ["ICORDS=G", "IID1=doe gray"]),
        ):
            command = [exe, "-q", "-of", "NITF", "-co", "IC=NC", "-co", "FDT=20240102030405", "-co", "IDATIM=20240102030405", "-co", "OSTAID=DOE"]
            for option in options:
                command += ["-co", option]
            run(command + [source, "x.ntf"], cwd=tmp)
            put("fixed_nitf", sample, (Path(tmp) / "x.ntf").read_bytes(), ROOT.parent)


def wpa_handshake_hash(essid, psk, number):
    """A line of the hashcat 22000 format for the second message of a handshake of WPA2 (key version 2), with a MIC computed
    from the passphrase, so that the handshake is the one that a real client would send."""
    import hmac

    ap, station = bytes([2, 0, 0, 0, 0, number]), bytes([2, 0, 0, 0, 1, number])
    nonce_ap, nonce_station = bytes((i + number) & 255 for i in range(32)), bytes((100 + i + number) & 255 for i in range(32))
    pmk = hashlib.pbkdf2_hmac("sha1", psk, essid, 4096, 32)
    data = min(ap, station) + max(ap, station) + min(nonce_ap, nonce_station) + max(nonce_ap, nonce_station)
    kck = b"".join(hmac.new(pmk, b"Pairwise key expansion\0" + data + bytes([i]), hashlib.sha1).digest() for i in range(4))[:16]
    rsn = bytes.fromhex("30140100000fac040100000fac040100000fac020000")
    key = struct.pack(">BHHQ", 2, 0x010A, 16, 1) + nonce_station + bytes(16 + 8 + 8 + 16) + struct.pack(">H", len(rsn)) + rsn
    eapol = bytes([2, 3]) + struct.pack(">H", len(key)) + key
    mic = hmac.new(kck, eapol, hashlib.sha1).digest()[:16]
    return "WPA*02*" + "*".join(x.hex() for x in (mic, ap, station, essid, nonce_ap, eapol)) + "*00\n"


def make_hccap():
    # the handshakes are put in a capture by hcxhash2cap, and hcxpcapngtool writes the files for hashcat (mode 2500)
    for tool in ("hcxhash2cap", "hcxpcapngtool"):
        need(tool)
    networks = [(b"doe-net", b"doe-password", 1), (b"second", b"another passphrase", 2)]
    with tempfile.TemporaryDirectory() as tmp:
        for count, output in ((1, "hccap"), (2, "hccapx")):
            (Path(tmp) / "h.22000").write_text("".join(wpa_handshake_hash(*network) for network in networks[:count]))
            run(["hcxhash2cap", "--pmkid-eapol=h.22000", "-c", "h.cap"], cwd=tmp)
            run(["hcxpcapngtool", f"--{output}=x.{output}", "h.cap"], cwd=tmp)
            put(f"network/{output}", "hcxtools_" + ("one_network" if count == 1 else "two_networks"), (Path(tmp) / f"x.{output}").read_bytes())
            (Path(tmp) / "h.cap").unlink()


def make_freedoom():
    # the lumps of Freedoom (BSD-3-clause): a whole WAD is 28 MB, so a WAD of some lumps that the definition reads (of one
    # small map, E2M8), and the GENMIDI lump by itself
    source = Path("/usr/share/games/doom/freedoom1.wad")
    if not source.exists():
        raise Missing("freedoom (/usr/share/games/doom/freedoom1.wad)")
    data = source.read_bytes()
    count, offset = struct.unpack_from("<ii", data, 4)
    directory = [struct.unpack_from("<ii8s", data, offset + 16 * i) for i in range(count)]
    lumps = [(name.rstrip(b"\0").decode(), data[position : position + size]) for position, size, name in directory]

    def lump(name, after=None):
        start = [n for n, _ in lumps].index(after) if after else 0
        return next(blob for n, blob in lumps[start:] if n == name)

    def wad(magic, entries):
        body, table = b"", b""
        for name, blob in entries:
            table += struct.pack("<ii8s", 12 + len(body), len(blob), name.encode().ljust(8, b"\0"))
            body += blob
        return magic + struct.pack("<ii", len(entries), 12 + len(body)) + body + table

    def level(*names):
        return [("E2M8", b"")] + [(name, lump(name, "E2M8")) for name in names]

    # the lumps of a map are big (a sample would have a reference output of 1 MB), so a map has some of them
    put("game/doom_wad", "freedoom_pwad_e2m8", wad(b"PWAD", level("THINGS", "VERTEXES", "SECTORS", "BLOCKMAP")))
    put("game/doom_wad", "freedoom_iwad_e2m8", wad(b"IWAD", level("THINGS", "VERTEXES") + [("PNAMES", lump("PNAMES")), ("TEXTURE2", lump("TEXTURE2"))]))
    put("media/genmidi_op2", "freedoom_genmidi", lump("GENMIDI"))


def make_andes():
    # mt7601u.bin of linux-firmware, as it is (the licence is in third_party_licences/ralink_firmware.txt)
    for path in (Path("/lib/firmware/mediatek/mt7601u.bin"), Path("/usr/lib/firmware/mediatek/mt7601u.bin")):
        if path.exists():
            put("firmware/andes_firmware", "mt7601u", path.read_bytes())
            return
    raise Missing("firmware-mediatek (mediatek/mt7601u.bin)")


def make_uf2():
    # uf2conv.py of Microsoft (the UF2CONV variable names it; uf2families.json is in the same directory): a binary file
    # for an RP2040, and an Intel HEX file for an nRF52
    script = os.environ.get("UF2CONV")
    if not script or not Path(script).exists():
        raise Missing("uf2conv.py (the UF2CONV variable)")
    program = bytes((i * 7 + (i >> 5)) & 255 for i in range(700))
    hex_lines = []
    for address in range(0, 96, 16):
        record = bytes([16, 0, address]) + b"\0" + bytes((address + i * 3) & 255 for i in range(16))
        hex_lines.append(":" + (record + bytes([(-sum(record)) & 255])).hex().upper())
    hex_lines.append(":00000001FF")
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "in.bin").write_bytes(program)
        (Path(tmp) / "in.hex").write_text("\n".join(hex_lines) + "\n")
        run([sys.executable, "-I", script, "-c", "-b", "0x10000000", "-f", "RP2040", "-o", "a.uf2", "in.bin"], cwd=tmp)
        put("firmware/uf2", "uf2conv_rp2040_bin", (Path(tmp) / "a.uf2").read_bytes())
        run([sys.executable, "-I", script, "-c", "-f", "NRF52", "-o", "b.uf2", "in.hex"], cwd=tmp)
        put("firmware/uf2", "uf2conv_nrf52_hex", (Path(tmp) / "b.uf2").read_bytes())


def make_wmf():
    # Inkscape exports a drawing of a rectangle, a polygon and a circle to a Windows Metafile
    exe = shutil.which("inkscape")
    if not exe:
        raise Missing("inkscape")
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48" viewBox="0 0 64 48">'
        '<rect x="2" y="2" width="60" height="44" fill="#2255aa" stroke="#000000" stroke-width="2"/>'
        '<polygon points="12,38 32,8 52,38" fill="#cc3300"/><circle cx="32" cy="30" r="6" fill="#ffffff"/></svg>\n'
    )
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "in.svg").write_text(svg)
        run([exe, "in.svg", "--export-type=wmf", "--export-filename=x.wmf"], cwd=tmp)
        put("image/wmf", "inkscape_shapes", (Path(tmp) / "x.wmf").read_bytes())


PHAR_CODE = r"""
$dir = $argv[1];
@mkdir("$dir/src/lib", 0777, true);
file_put_contents("$dir/src/index.php", "<?php echo 'doe';\n");
file_put_contents("$dir/src/lib/util.php", "<?php function f() {}\n");
foreach (["src/index.php", "src/lib/util.php", "src/lib", "src"] as $path) { chmod("$dir/$path", is_dir("$dir/$path") ? 0755 : 0644); touch("$dir/$path", 1700000000); }
$phar = new Phar("$dir/x.phar");
$phar->startBuffering();
$phar->buildFromDirectory("$dir/src");
$phar->setStub("<?php __HALT_COMPILER();");
$phar->setAlias("doe.phar");
$phar->setMetadata(new stdClass());
$phar["lib/util.php"]->setMetadata(["foo" => 1]);
$phar->setSignatureAlgorithm(Phar::SHA1);
$phar->stopBuffering();
"""


def make_phar():
    exe = shutil.which("php") or shutil.which("php8.4") or shutil.which("php8.3")
    if not exe:
        raise Missing("php")
    with tempfile.TemporaryDirectory() as tmp:
        run([exe, "-d", "phar.readonly=0", "-r", PHAR_CODE, "--", tmp])
        data = (Path(tmp) / "x.phar").read_bytes()
    # the definition reads what comes after the stub, which ends with __HALT_COMPILER(); and the ` ?>` and line end that PHP puts after it
    halt = data.index(b"__HALT_COMPILER();") + len(b"__HALT_COMPILER();")
    end = re.compile(rb" ?(\?>)?(\r?\n)?").match(data, halt).end()
    put("archive/phar_without_stub", "php_two_files", data[end:])


def make_dbf_shapefile():
    import dbf
    import shapefile

    with tempfile.TemporaryDirectory() as tmp:
        table = dbf.Table(str(Path(tmp) / "x.dbf"), "name C(12); size N(8,2); count N(5,0); seen D; ok L", dbf_type="db3")
        table.open(dbf.READ_WRITE)
        import datetime

        for index, name in enumerate(["alpha", "beta", "gamma"]):
            table.append((name, 1.5 * (index + 1), index * 100, datetime.date(2020, 5, 17 + index), index % 2 == 0))
        table.close()
        put("database/dbf", "dbf_library_three_rows", (Path(tmp) / "x.dbf").read_bytes())
        base = str(Path(tmp) / "x")
        with shapefile.Writer(base, shapeType=shapefile.POINT) as writer:
            writer.field("NAME", "C", 10)
            for index, (x, y) in enumerate([(1.0, 2.0), (3.5, -4.25), (10.0, 20.0)]):
                writer.point(x, y)
                writer.record(f"p{index}")
        put("geospatial/shapefile_main", "pyshp_points", Path(base + ".shp").read_bytes())
        put("geospatial/shapefile_index", "pyshp_points", Path(base + ".shx").read_bytes())
        with shapefile.Writer(base + "_polygon", shapeType=shapefile.POLYGON) as writer:
            writer.field("NAME", "C", 10)
            writer.poly([[[0, 0], [0, 5], [5, 5], [5, 0], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 1]]])
            writer.record("square")
        put("geospatial/shapefile_main", "pyshp_polygon", Path(base + "_polygon.shp").read_bytes())
        put("geospatial/shapefile_index", "pyshp_polygon", Path(base + "_polygon.shx").read_bytes())


# ── media (ffmpeg) ───────────────────────────────────────────────────────────
def ffmpeg():
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        raise Missing("ffmpeg (or pip install imageio-ffmpeg)")


def make_ffmpeg():
    exe = ffmpeg()
    video = ["-f", "lavfi", "-i", "testsrc=size=32x32:rate=5:duration=0.6"]
    audio = ["-f", "lavfi", "-i", "sine=frequency=440:duration=0.2:sample_rate=8000"]
    quiet = ["-v", "error", "-y", "-bitexact", "-fflags", "+bitexact"]
    with tempfile.TemporaryDirectory() as tmp:
        def encode(name, sample, path, args):
            out = Path(tmp) / name
            try:
                run([exe, *quiet, *args, str(out)])
            except subprocess.CalledProcessError as error:
                skipped.append(f"{path}: {error.stderr.decode().strip().splitlines()[-1] if error.stderr else 'ffmpeg failed'}")
                return
            put(path, sample, out.read_bytes())

        encode("x.mov", "ffmpeg_mjpeg", "media/quicktime_mov", [*video, "-c:v", "mjpeg", "-q:v", "10", "-f", "mov"])
        encode("x.ivf", "ffmpeg_vp8", "media/vp8_duck_ivf", [*video, "-c:v", "libvpx", "-b:v", "50k", "-f", "ivf"])
        encode("x.ogg", "ffmpeg_vorbis", "media/ogg", [*audio, "-c:a", "libvorbis", "-q:a", "0", "-f", "ogg"])
        encode("x.au", "ffmpeg_pcm", "media/au", [*audio, "-c:a", "pcm_s16be", "-f", "au"])
        encode("x.voc", "ffmpeg_pcm_u8", "media/creative_voice_file", [*audio, "-c:a", "pcm_u8", "-f", "voc"])


def make_avi():
    # read by formats/fixed_avi: the definition of the gallery does not skip the padding byte after a chunk of odd size (#278); ffmpeg
    # writes the "Lavf" text of its ISFT entry, 13 bytes, and a pad byte after it
    exe = ffmpeg()
    video = ["-f", "lavfi", "-i", "testsrc=size=32x32:rate=5:duration=0.6"]
    audio = ["-f", "lavfi", "-i", "sine=frequency=440:duration=0.2:sample_rate=8000"]
    quiet = ["-v", "error", "-y", "-bitexact", "-fflags", "+bitexact"]
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "x.avi"
        run([exe, *quiet, *video, *audio, "-c:v", "mjpeg", "-q:v", "10", "-c:a", "pcm_s16le", "-f", "avi", str(out)])
        put("fixed_avi", "ffmpeg_mjpeg_pcm", out.read_bytes(), ROOT.parent)


# ── network (the libraries write the frames) ─────────────────────────────────
def make_websocket():
    from websockets.frames import Frame, Opcode

    put("network/websocket", "websockets_text", Frame(Opcode.TEXT, b"hello doe", True).serialize(mask=False))
    # a text frame that a client sends is masked, and the definition decodes the masked bytes: the text is not valid (#279)
    put("network/websocket", "websockets_text_masked", Frame(Opcode.TEXT, b"hello doe", True).serialize(mask=True))
    put("network/websocket", "websockets_binary", Frame(Opcode.BINARY, bytes(range(200)), True).serialize(mask=False))
    put("network/websocket", "websockets_ping", Frame(Opcode.PING, b"ok", True).serialize(mask=True))


def client_hello_body(record):
    # OpenSSL writes a TLS record (5 bytes: type 22, version, length) with a handshake message in it (4 bytes: type 1,
    # length); the gallery's definition is of the body of the ClientHello alone, so the 9 bytes are cut off
    assert record[0] == 22 and record[5] == 1 and len(record) == 5 + int.from_bytes(record[3:5], "big"), "not one ClientHello record"
    return record[9:]


def make_tls():
    # OpenSSL writes the ClientHello that a client sends first: a memory BIO, no network
    context = ssl.create_default_context()
    incoming, outgoing = ssl.MemoryBIO(), ssl.MemoryBIO()
    connection = context.wrap_bio(incoming, outgoing, server_hostname="example.org")
    try:
        connection.do_handshake()
    except ssl.SSLWantReadError:
        pass
    put("network/tls_client_hello", "openssl_example_org", client_hello_body(outgoing.read()))
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.maximum_version = ssl.TLSVersion.TLSv1_2
    incoming, outgoing = ssl.MemoryBIO(), ssl.MemoryBIO()
    connection = context.wrap_bio(incoming, outgoing, server_hostname="doe.test")
    try:
        connection.do_handshake()
    except ssl.SSLWantReadError:
        pass
    put("network/tls_client_hello", "openssl_tls12", client_hello_body(outgoing.read()))


ALL = [
    make_gettext, make_dtb, make_uimage, make_cc65, make_tap, make_xar, make_zchunk, make_zisofs, make_android,
    make_partition_tables, make_vmdk, make_vfat, make_pcf, make_pak, make_avi, make_lzh, make_rar, make_rpm, make_iconv, make_java_class, make_dex, make_gpg, make_msi, make_pe, make_windres, make_dcx, make_wmf, make_uf2, make_andes, make_freedoom, make_hccap, make_nitf, make_xwd, make_edid, make_netmon, make_php, make_ruby, make_phar,
    make_dbf_shapefile, make_ffmpeg, make_websocket, make_tls, make_mar, make_efi, make_cpio, make_lzma_alone, make_lzip, make_zlib_stream, make_snappy, make_compress_z, make_lzop, make_brotli, make_decoders, make_woff2, make_xz, make_zstd, make_lz4, make_gzip, make_bzip2,
]

# Not made (#278):
# log/hashcat_restore has no function: hashcat 6.2.6 does not finish its backend initialisation (the pocl OpenCL kernel build) in
# a container of 1 GB, and no restore file is written.
# The MAR of the pip `mar` and the bare EFI list of efitools are in samples_without_reference/ and are read by
# the library types `mar_archive` and `efi_signature_list`.

if __name__ == "__main__":
    failed = []
    for function in ALL:
        try:
            function()
        except Missing as error:
            skipped.append(f"{function.__name__}: needs {error}")
        except Exception as error:  # report them all, so that one tool that breaks does not hide the rest
            detail = error.stderr.decode().strip()[-300:] if isinstance(error, subprocess.CalledProcessError) and error.stderr else ""
            failed.append(f"{function.__name__}: {type(error).__name__}: {error} {detail}")
    print("written:", ", ".join(sorted(made)))
    if skipped:
        print("skipped:", *skipped, sep="\n  ")
    if failed:
        print("failed:", *failed, sep="\n  ")
        sys.exit(1)
