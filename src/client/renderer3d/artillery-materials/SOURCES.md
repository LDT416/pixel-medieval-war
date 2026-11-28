# 炮身、炮架和炮弹的材质来源

游戏内的网格为本项目绘制。炮车的轮廓、炮耳附近的提把、木制辐条和外层铁箍参考法国军事博物馆展出的格里博瓦尔炮系。[藏品与实物照片](https://www.musee-armee.fr/collections/explorer-les-collections/portofolios/le-systeme-gribeauval.html)

| 本地文件前缀 | 外观与加工 | 原始资产 |
| --- | --- | --- |
| `wood-` | 将细木纹用于炮架和辐条，在顶点颜色上叠加橄榄色涂装。 | [Poly Haven · Fine Grained Wood](https://polyhaven.com/a/fine_grained_wood) |
| `bronze-` | 从旧黄铜器皿选取磨损金属表面，剪裁并调色，表现游戏炮管的青铜质感。 | [Poly Haven · Brass Pan 01](https://polyhaven.com/a/brass_pan_01) |
| `iron-` | 从磨蚀钢板中截取连续区域，去掉板缝。压暗后用于轮箍、铁件和球形弹体。 | [Poly Haven · Metal Plate 02](https://polyhaven.com/a/metal_plate_02) |

每种材质包含颜色、OpenGL 法线和粗糙度三张本地 WebP。镜像拼接时同步修正法线方向。资源随游戏打包，游玩时无需连接素材站。三组来源资产均以 CC0 提供。[Poly Haven 授权说明](https://polyhaven.com/license)
