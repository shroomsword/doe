# Faults of gallery definitions

These are the faults that real files, written by command line tools, showed in the
[Kaitai Struct format gallery](https://github.com/kaitai-io/kaitai_struct_formats)
(#278). Each has a corrected copy in `formats/` named `fixed_<name>`, tested with
the real file, and the text below is for an issue or a pull request of the gallery
(this repository cannot file it).

## `filesystem/vmware_vmdk`: the grain directories are read with the size of a grain

Found with a file of `qemu-img create -f vmdk -o subformat=monolithicSparse x.vmdk 1M`
(`conformance/samples/fixed_vmware_vmdk/`; QEMU 10.0, the same for `streamOptimized`).

`vmware_vmdk.ksy` reads the two grain directories as

```yaml
  grain_primary:
    pos: start_primary_grain * _root.len_sector
    size: size_grain * _root.len_sector
```

but `size_grain` is the size of a *grain* (the unit of the data of the disk: 128
sectors, 64 KiB, in the files of QEMU and VMware), not of the grain *directory*. A
grain directory has one 4-byte entry for each grain table, that is
`ceil(capacity / (size_grain * num_grain_table_entries))` entries, padded to a
whole sector (one sector, 512 bytes, for this disk). For this file the primary
directory is at sector 26, so the definition reads up to byte 78848 of a file of
65536 bytes, and fails (`requested 65536 bytes, but only 52224 bytes available`).

The corrected instances:

```yaml
  num_grain_directory_entries:
    value: (size_max + size_grain * num_grain_table_entries - 1) / (size_grain * num_grain_table_entries)
  len_grain_directory:
    value: (num_grain_directory_entries * 4 + len_sector - 1) / len_sector * len_sector
  grain_primary:
    pos: start_primary_grain * _root.len_sector
    size: len_grain_directory
    type: grain_directory
    if: start_primary_grain > 0
  grain_secondary:
    pos: start_secondary_grain * _root.len_sector
    size: len_grain_directory
    type: grain_directory
    if: start_secondary_grain > 0
```

with a `grain_directory` type of `entries` (`u4`, repeated `_root.num_grain_directory_entries`
times). The `if` is for the files whose directory is at the end (`start_*_grain` is
`-1` in `streamOptimized` files made by some tools, and `0` when there is no
secondary one).

## `filesystem/vfat`: the time stamp of every entry of the root directory is read as a date

Found with an image of `mkfs.vfat -C -F 12 -n DOE -s 1 -r 16 -f 1 x.img 48`, and `mcopy` of
`DATA.TXT` and `hello_long_name.txt` (`conformance/samples/fixed_vfat/`; dosfstools 4.2, mtools).

`vfat.ksy` reads each of the `max_root_dir_rec` entries of the root directory with

```yaml
      - id: last_write_time
        size: 4
        type: dos_datetime
```

and `dos_datetime` has `valid` on the fields of the date and the time (`day: min 1`,
`month: min 1, max 12`, `second_div_2: max 29`, ...). Two kinds of entry have no time
stamp there:

- the entries that are not used are all zeros, so the date is month 0 and day 0
  (`not in range, min [1], but got [0]`). Every image has them, since the root directory
  is not full;
- the entries of a long name (attribute `0x0F`, which the definition already calls
  `long_name`) hold characters of the name there, so the time is read from them
  (`second_div_2 ... validation failed`).

The corrected field reads the 4 bytes as a `dos_datetime` only for an entry that has a
time stamp, and leaves them as bytes for the others:

```yaml
      - id: last_write_time
        size: 4
        type:
          switch-on: has_timestamp
          cases:
            true: dos_datetime
    instances:
      has_timestamp:
        value: file_name[0] != 0 and not attrs.long_name
```

(An entry that was deleted starts with `0xE5` and keeps its time stamp, so it is still
read as a date.)

## `font/pcf_font`: the byte order of the tables is ignored

Found with `micro.pcf.gz` of xfonts-base (public domain) and fonts of `bdftopcf` 1.1 in the three
combinations of `-m/-l` and `-M/-L` (`conformance/samples/fixed_pcf_font/`).

The header of each table has a `format` whose `is_big_endian` bit says the byte order of the integers
of that table, but `pcf_font.ksy` has no `meta/endian`, so every table is read as little-endian. The
fonts of X.Org are big-endian (format `0x0e`/`0x10e`): `num_props`, the offsets and the metrics come
out wrong. Each of `properties`, `bitmaps`, `bdf_encodings`, `swidths` and `glyph_names` needs

```yaml
    meta:
      endian:
        switch-on: _parent.format.is_big_endian
        cases:
          'true': be
          _: le
```

(the fields of `format` itself are bits and bytes, so the `format` type is unaffected).

Also, `bdftopcf` declares the BDF accelerators table (type `0x100`) with `len_body` 100 and writes
72 bytes, so `body` fails at the end of the file. `size` of `body` can be
`ofs_body + len_body > _root._io.size ? _root._io.size - ofs_body : len_body`.

## `media/avi`: the padding byte after a chunk of odd size is not skipped

Found with an AVI of ffmpeg (`conformance/samples/fixed_avi/`): its `ISFT` entry is the 13 bytes of
`Lavf...`, followed by a pad byte. RIFF pads each chunk to an even size, but `block` ends at `data`,
so the next `four_cc` starts one byte early. `block` needs, after `data`,

```yaml
      - id: padding
        size: block_size % 2
```

## `image/nitf`: the compression rate code is read for an uncompressed image

Found with files of `gdal_translate -of NITF -co IC=NC` (`conformance/samples/fixed_nitf/`). The
`image_sub_header` reads `compression_rate_code` (`COMRAT`, 4 bytes) after `img_compression` (`IC`)
always, but the field is only in the header when `IC` is a compressed one (not `NC` or `NM`), so
every following field is shifted by 4 bytes. It needs

```yaml
        if: img_compression != 'NC' and img_compression != 'NM'
```

## `archive/mozilla_mar`: the product version does not start 64 bytes after the channel name

Found with MAR files of Mozilla's own `mar` tool (`modules/libmar` of mozilla-central, built without
signing; `mar -V 1.0 -H doe -c x.mar ...`; `conformance/samples/fixed_mozilla_mar/`). The block
`product_information_block` has `mar_channel_name` as `strz` in `size: 64` and `product_version` as
`strz` in `size: 32`, but `mar_create.c` writes the two strings one after the other, each with its
NUL (and pads the block to the end), so the version comes out empty (`1.0` follows `doe\0` directly).
The two fields should be plain `strz` (no `size`).

## `filesystem/cramfs`: the data of every inode is read as a directory, a file and a link

Found with an image of `mkcramfs` of cramfs-tools (`conformance/samples/fixed_cramfs/`): a root with
`a.txt`, `dir/big.txt`, `dir/data.bin` and a link. The instances `as_reg_file`, `as_symlink` and
`as_dir` of `inode` read at `offset` for every inode, whatever its type, so the data of a file is
parsed as a directory (and a directory as a file) and the parse fails or gives nonsense. Each needs
an `if` on the type, which `inode` has as an instance:

```yaml
      as_reg_file:
        if: type == file_type::reg_file
      as_symlink:
        if: type == file_type::symlink
      as_dir:
        if: type == file_type::dir
```
