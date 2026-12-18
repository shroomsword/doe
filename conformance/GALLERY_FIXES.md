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

The files that read right are only the ones whose `size_grain` is small, as the
file that the gallery's test uses probably is.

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
