巴洛克圣骸战场立牌

这四张透明 RGBA PNG 结合了佛罗伦萨 La Specola 解剖蜡像与欧洲地下墓穴圣物箱的造型。靴底、轿足或根部贴齐画布底边，供 3D 战场立牌使用。UI 兵牌从上一级目录读取对应槽位的 portrait_*.webp。直接用 file:// 打开时，立牌使用下表的内置映射。

战场槽位           对应文件                 尺寸       中文名
silver_guard       silver_guard.png         256×256    帝国祝圣银弹近卫连
deep_one_pack      rose_proliferator.png    256×256    圣膏增生兵
shoggoth_titan     reliquary_colossus.png   320×320    圣骸轿辇
abyssal_tentacle   ossuary_tendril.png      256×256    象牙骨蔷薇荆棘丛

manifest.json 的 aliases 将战场槽位映射到文件主名，overrides 列出允许加载的名称，可省略 .png。加载器先读映射文件，解码失败时再尝试清单中的同名槽位 PNG。若要优先使用自定义 deep_one_pack.png，将文件放在本目录并移除 aliases 中的 deep_one_pack 条目。旧版仅含 overrides 的清单同样支持直接使用槽位文件名。
