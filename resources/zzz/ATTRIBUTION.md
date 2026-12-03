# ZZZ-Plugin data and calculation sync

The ZZZ public maps and damage rule data in this directory were synchronized from
[YUYUYUYU2147/ZZZ-Plugin](https://github.com/YUYUYUYU2147/ZZZ-Plugin), `main`
at commit `f02b7727f43cc851affbbd920547c27e63cc0399` (2026-12-02).

The upstream project is licensed under GNU AGPL v3; its license text is included
as [ZZZ-Plugin-LICENSE.txt](ZZZ-Plugin-LICENSE.txt). HoYoGet adapts the public
damage data to its own calculation path and does not import the upstream runtime
engine or templates.

Regenerate local tables from an upstream checkout with:

```sh
node tools/extract_zzz_char_stat.mjs --zzz-root /path/to/ZZZ-Plugin
node tools/extract_zzz_item_stat.mjs --zzz-root /path/to/ZZZ-Plugin
node tools/extract_zzz_skill_rate.mjs --zzz-root /path/to/ZZZ-Plugin
node tools/extract_zzz_buff.mjs --zzz-root /path/to/ZZZ-Plugin
```
