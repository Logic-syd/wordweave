# Local learning dictionary / 本地学习词典

`learning-words.json` is a derived, bounded subset of [ECDICT](https://github.com/skywind3000/ECDICT) at commit `39cfb9672c0906b63569e0453c2e6abfb9ab182a`, under the MIT license. The license is distributed as [ECDICT-LICENSE.txt](../static/ECDICT-LICENSE.txt). The original CSV SHA-256 is `d1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc`.

Each entry contains `[Chinese meanings, part of speech, frequency rank, inflected forms]`. The build script retains up to 12,000 lower-case entries and excludes very common headwords. These are dictionary references, not guaranteed contextual definitions. The bounded export contains primary senses and one part of speech; `learning-words.ts` adds contextual verb senses and common inflections that would otherwise be missed. `expression-meanings.ts` contains whole technical concepts and useful collocations.

From 0.4.5, selection targets one English expression per approximately 35/20/12 original words and spreads matches across the paragraph. Domain terms rank first; nonbasic dictionary words can fill gaps when their meaning matches the Chinese. Frequency is a secondary ranking signal, not the sole criterion. Only meanings of at least two Chinese characters are aligned. Ambiguous repeated matches are skipped unless source and translated occurrence counts agree. Elementary words and compound fragments are excluded. This heuristic does not guarantee semantic accuracy or universal coverage, and skips unreliable matches rather than inventing a translation. Technical senses (such as agent → 智能体) never override a different translated sense. No network request is made for vocabulary, and normal builds do not download data.

词典在插件本机运行，不查询在线词典。0.4.5 按段落长度和位置分配英文密度，优先完整专业术语，再用有学习价值的普通词和搭配补充。词频仅辅助排序；基础词、连接词和复合词碎片仍用中文。内置数据只含主要释义和词性，本地补充常用动词义及变形。中文对齐至少两个字；重复含义无法可靠对应时跳过。对齐是有限的规则判断，不能保证覆盖所有语境，也不会为凑数强行更换语义。专业义（如 agent → 智能体）不能替换译文中的其他含义。少／中／多分别约每 35／20／12 个原文词保留一个词或词组，无独立词表，常规构建不下载数据。

Rebuild from the pinned source CSV / 从固定版本源文件重建：

```sh
python extension/scripts/build-learning-dictionary.py path/to/ecdict.csv
```
