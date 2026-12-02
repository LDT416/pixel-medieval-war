interface ArchiveEntry {
  id: string;
  quoteOrig: string;
  lang: 'fr' | 'en' | 'de' | 'la';
  quoteZh: string;
  attribution: string;
  category: '原典' | '策展纪事' | '拟录' | '暗线手稿';
}

function entry(id: string, lang: ArchiveEntry['lang'], quoteOrig: string, quoteZh: string,
  attribution: string, category: ArchiveEntry['category']): ArchiveEntry {
  return { id, quoteOrig, lang, quoteZh, attribution, category };
}

// Only 原典 denotes a literal historical quotation. The other texts were composed for this gallery.
export const archiveEntries = [
  // https://www.e-rara.ch/download/pdf/25335767.pdf (proclamation, printed p. 16)
  entry('eagle', 'fr', 'L’aigle, avec les couleurs nationales, volera de clocher en clocher jusqu’aux tours de Notre-Dame.',
    '雄鹰将携着三色旗，从一座钟楼飞向另一座钟楼，直至巴黎圣母院的双塔。', '拿破仑·波拿巴 · 儒昂湾告军书，1815 年 3 月', '原典'),
  // https://clausewitzstudies.org/readings/VomKriege1832/_VKwholetext.htm (I.7)
  entry('friction', 'de', 'Es ist alles im Kriege sehr einfach, aber das Einfachste ist schwierig.',
    '战争中的一切都很简单，可最简单的事也很难。', '卡尔·冯·克劳塞维茨 ·《战争论》第一卷第七章', '原典'),
  entry('bridge', 'fr', 'Le pont de Charleroi ne porte qu’un nom sur la carte. Pour le train des équipages, il dure toute une matinée.',
    '地图上，沙勒罗瓦的桥只占一个地名。辎重队要用整个早晨才能走过它。', '桑布尔河渡口 · 6 月 15 日', '策展纪事'),
  // The London Gazette Extraordinary 17028, Wellington to Bathurst, 19 June.
  entry('dispatch', 'en', 'I did not hear of these events till the evening of the 15th',
    '我直到十五日傍晚才听到这些消息。', '阿瑟·韦尔斯利，惠灵顿公爵 · 致巴瑟斯特伯爵战报节录', '原典'),
  entry('ney', 'fr', 'Aux Quatre-Bras, quatre routes tiennent dans le creux de la main du cartographe. Ney les mesure en heures.',
    '在制图师掌中，四臂村的四条路一手可覆。到了内伊手里，却得用钟点来量。', '米歇尔·内伊元帅 · 四臂村展签', '策展纪事'),
  entry('ligny', 'de', 'Nach Ligny gingen die Preußen auf Wavre zurück. Auf dem nassen Papier blieb die Straße nach Westen offen.',
    '利尼之后，普军退向瓦夫尔。被雨水打湿的图纸上，向西的道路仍然敞着。', '格布哈德·冯·布吕歇尔 · 利尼撤军纪事', '策展纪事'),
  entry('carnot', 'fr', 'Dans les colonnes d’un registre, le pain et les souliers précèdent les noms des victoires.',
    '翻开簿册，面包与军鞋，总记在胜仗的名字前头。', '拉扎尔·卡诺 · 动员与军需展签', '策展纪事'),
  entry('bulletin', 'fr', 'Le courrier est parti à la nuit. On a laissé une ligne blanche pour le nom du village.',
    '信使乘夜去了。发文簿上特意空出一行，等人补写村名。', '《法兰西帝国第 1815 号战地公报》· 游戏拟录', '拟录'),
  entry('rifles', 'en', 'The green coat dried by the fire. The little book in its pocket kept the rain between its leaves.',
    '绿军衣已在火边烘干，衣袋里的小日记，页与页间还存着那场雨。', '第 95 步枪团战史日记 · 游戏拟录', '拟录'),
  entry('orchard', 'en', 'At Hougoumont the orchard had a name before the battle. The trees kept it after the walls were burnt.',
    '乌古蒙的果园在战前已有名字。院墙烧过以后，树还守着那个名字。', '乌古蒙庄园 · 6 月 18 日', '策展纪事'),
  entry('farm', 'de', 'Auf dem Hof von La Haie Sainte endet die Landkarte an einer Mauer. Für die Männer dort begann die Welt an dieser Mauer.',
    '拉海圣农庄，地图画到一堵墙便停笔了。对墙后的人来说，天地正从那里开始。', '英王德意志军团 · 农庄藏图题记', '策展纪事'),
  entry('staff', 'fr', 'Le pli porte l’heure du départ. L’heure de la lecture appartient au cavalier, au cheval et au chemin.',
    '封套上写着发信时刻。至于何时能读到，却要问骑手、问马、问路。', '北方军团 · 参谋部行文展签', '策展纪事'),
  entry('guard', 'fr', 'Au soir, les plis du drapeau mangent ses trois couleurs. Il reste assez de jour pour voir la hampe.',
    '暮色把三种旗色收进布褶。天光仅够辨出那根旗杆。', '帝国近卫军 · 圣让山脊晚景', '策展纪事'),
  entry('roll', 'en', 'A roll call is read in two voices, the sergeant’s and the silence after each name.',
    '点名时有两种声音，一是军士的嗓音，一是每个姓名之后的静默。', '第 95 步枪团战史日记 · 次晨页拟录', '拟录'),
  entry('carnet', 'fr', 'Sous la cire rouge, on distingue encore la marque du pouce de celui qui ferma le pli.',
    '红蜡底下依稀可辨，一枚封信人留下的拇指纹。', '《法兰西帝国第 1815 号战地公报》· 封套拟录', '拟录'),
  entry('rose', 'la', 'Rosa in cera dormit. Frangitur sigillum et tota hiems odorem reddit.',
    '蔷薇眠于蜡中。封印一裂，整整一冬的香气便还了回来。', '《蔷薇圣膏编年史 · Chronica Balsami Rosae》', '暗线手稿'),
  entry('crypt', 'fr', 'Nous avons compté sept marches en descendant. La cire de la huitième portait déjà nos pas.',
    '下行时共数了七级。第八级的蜡上，早已印着我们的脚步。', '《圣丹尼斯地下圣室密录》· 守夜人手记', '暗线手稿'),
  entry('vigil', 'la', 'Sub altari rosa sine terra crescit. Nomen eius in margine nemo scripsit.',
    '祭坛下，蔷薇离土而生。卷边留着空白，无人写下它的名字。', '《蔷薇圣膏编年史》· 圣室卷边注', '暗线手稿'),
];
