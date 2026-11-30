# Local learning dictionary / 本地学习词典

`learning-words.json` is a derived, bounded subset of [ECDICT](https://github.com/skywind3000/ECDICT) at commit `39cfb9672c0906b63569e0453c2e6abfb9ab182a`, under the MIT license. The license is distributed as [ECDICT-LICENSE.txt](../static/ECDICT-LICENSE.txt). The original CSV SHA-256 is `d1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc`.

Each entry contains `[Chinese meanings, part of speech, frequency rank, inflected forms]`. The build script retains up to 12,000 lower-case vocabulary entries, excludes very common headwords, and keeps simple primary definitions. Short primary senses are preserved for reference but single Chinese characters are not used for inline alignment. These are dictionary references, not guaranteed contextual definitions. Context-aligned terms are embedded only when a unique Chinese meaning matches; other candidates appear separately as vocabulary references.

该词典在插件本机运行，不查询在线词典。词频用于初步挑词，不代表用户一定不认识。释义来自词典；无法与译文可靠对应的词，显示在「本段生词」中，词卡注明「词典参考」。常规构建不会下载数据。

Rebuild from the pinned source CSV / 从固定版本源文件重建：

```sh
python extension/scripts/build-learning-dictionary.py path/to/ecdict.csv
```
