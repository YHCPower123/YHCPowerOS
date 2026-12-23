/** V15: existing static visual assets, not verified installation assemblies. */
export const environmentSources=[
  {
    "id": "pnnl-pv",
    "title": "PNNL · Solar Photovoltaic",
    "url": "https://www.pnnl.gov/projects/om-best-practices/solar-photovoltaic",
    "checkedAt": "2026-11-18",
    "scope": "屋顶、地面及跟踪支承的一般分类，不证明本模型结构安全。"
  },
  {
    "id": "worldbank-floating",
    "title": "World Bank / ESMAP / SERIS · Where Sun Meets Water (2019)",
    "url": "https://documents1.worldbank.org/curated/en/418961572293438109/pdf/Where-Sun-Meets-Water-Floating-Solar-Handbook-for-Practitioners.pdf",
    "checkedAt": "2026-11-18",
    "scope": "浮式系统与锚固系泊、水位条件的背景参考；未复制图版，不据此宣称本模型合规。"
  }
];
export const environmentCatalog=[
  {
    "id": "flat-building",
    "name": "平屋顶建筑",
    "url": "assets/environments/flat-building.glb",
    "applicationAssetId": "flat-building",
    "summary": "复用现有静态资产，供单元素讲解与场地手动放置；素材可用不等于完整场景。",
    "parts": [
      {
        "id": "shell",
        "name": "建筑外壳与基础",
        "match": [
          "Building shell",
          "Foundation"
        ],
        "meaning": "可见建筑体量，不包含结构配筋或承载模型。"
      },
      {
        "id": "windows",
        "name": "窗洞与玻璃",
        "match": [
          "Window reveal",
          "Window glass",
          "Window mullion",
          "Side glazing"
        ],
        "meaning": "外观窗体，不代表完整墙体开洞或室内空间。"
      },
      {
        "id": "door",
        "name": "入口门与把手",
        "match": [
          "Door"
        ],
        "meaning": "仅外观，不验证疏散。"
      },
      {
        "id": "drainage",
        "name": "落水管",
        "match": [
          "Downpipe"
        ],
        "meaning": "排水外观，未核验管径与排水能力。"
      },
      {
        "id": "roof",
        "name": "平屋面板",
        "match": [
          "Flat roof slab"
        ],
        "meaning": "屋面外形，不表示安装可用净面积。"
      },
      {
        "id": "parapet",
        "name": "女儿墙",
        "match": [
          "Parapet"
        ],
        "meaning": "边界障碍外形，未计算遮挡或荷载。"
      }
    ],
    "interfaces": [
      {
        "id": "flat-building-reference",
        "name": "场景关联语义",
        "role": "semantic",
        "partId": "roof",
        "description": "仅关联到该部件讲解，不是实测锚点、施工定位或可自动吸附接口。"
      }
    ],
    "knowledge": {
      "principle": "平屋顶建筑可作为屋顶光伏的场地表达。",
      "uses": [
        "单元素识别",
        "场景手动组合",
        "知识与视频候选素材"
      ],
      "cautions": [
        "仅教学可视化；未接正式知识库、视频生成或测算，不回写装机容量。",
        "真实屋面承载、防水、通道、遮挡和支架挂接未验证。",
        "源脚本具有建筑参数不等于网页已可修改层数、层高、门窗；本批为静态GLB。"
      ],
      "sources": [
        "pnnl-pv"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "flat-building-overview",
          "title": "平屋顶建筑整体",
          "parts": [],
          "note": "显示完整资产并说明限制。"
        },
        {
          "id": "flat-building-shell",
          "title": "建筑外壳与基础",
          "parts": [
            "shell"
          ],
          "note": "可见建筑体量，不包含结构配筋或承载模型。"
        },
        {
          "id": "flat-building-windows",
          "title": "窗洞与玻璃",
          "parts": [
            "windows"
          ],
          "note": "外观窗体，不代表完整墙体开洞或室内空间。"
        },
        {
          "id": "flat-building-door",
          "title": "入口门与把手",
          "parts": [
            "door"
          ],
          "note": "仅外观，不验证疏散。"
        },
        {
          "id": "flat-building-drainage",
          "title": "落水管",
          "parts": [
            "drainage"
          ],
          "note": "排水外观，未核验管径与排水能力。"
        },
        {
          "id": "flat-building-roof",
          "title": "平屋面板",
          "parts": [
            "roof"
          ],
          "note": "屋面外形，不表示安装可用净面积。"
        },
        {
          "id": "flat-building-parapet",
          "title": "女儿墙",
          "parts": [
            "parapet"
          ],
          "note": "边界障碍外形，未计算遮挡或荷载。"
        },
        {
          "id": "flat-building-relation",
          "title": "构件关系",
          "parts": [
            "shell",
            "windows"
          ],
          "note": "多选聚焦只说明空间关系，不证明物理连接。"
        }
      ]
    },
    "provenance": {
      "sourceDirectory": "pv_3d_base_v1",
      "sha256": "916fa2c5747146c45d6e844d54a4cf4390c337bc123550e50f872beb0408bb80",
      "sourceInspection": "已读build.py与catalog，旧validation仅作为历史记录；本轮重新解析GLTF并测量外包络。"
    }
  },
  {
    "id": "pitched-building",
    "name": "金属双坡屋顶建筑",
    "url": "assets/environments/pitched-building.glb",
    "applicationAssetId": "pitched-building",
    "summary": "复用现有静态资产，供单元素讲解与场地手动放置；素材可用不等于完整场景。",
    "parts": [
      {
        "id": "shell",
        "name": "建筑外壳与基础",
        "match": [
          "Building shell",
          "Foundation"
        ],
        "meaning": "可见建筑体量，不包含结构配筋或承载模型。"
      },
      {
        "id": "windows",
        "name": "窗洞与玻璃",
        "match": [
          "Window reveal",
          "Window glass",
          "Window mullion",
          "Side glazing"
        ],
        "meaning": "外观窗体，不代表完整墙体开洞或室内空间。"
      },
      {
        "id": "door",
        "name": "入口门与把手",
        "match": [
          "Door"
        ],
        "meaning": "仅外观，不验证疏散。"
      },
      {
        "id": "drainage",
        "name": "落水管",
        "match": [
          "Downpipe"
        ],
        "meaning": "排水外观，未核验管径与排水能力。"
      },
      {
        "id": "roof",
        "name": "金属双坡屋面与锁边",
        "match": [
          "Pitched metal roof",
          "Roof seam"
        ],
        "meaning": "锁边与坡面均为示意，不能视为已适配夹具。"
      },
      {
        "id": "gable",
        "name": "山墙",
        "match": [
          "Gable"
        ],
        "meaning": "单面山墙几何，不是承重结构。"
      }
    ],
    "interfaces": [
      {
        "id": "pitched-building-reference",
        "name": "场景关联语义",
        "role": "semantic",
        "partId": "roof",
        "description": "仅关联到该部件讲解，不是实测锚点、施工定位或可自动吸附接口。"
      }
    ],
    "knowledge": {
      "principle": "坡屋面可承载场景表达，但安装方式取决于实际屋面和结构。",
      "uses": [
        "单元素识别",
        "场景手动组合",
        "知识与视频候选素材"
      ],
      "cautions": [
        "仅教学可视化；未接正式知识库、视频生成或测算，不回写装机容量。",
        "锁边几何不等于实际板型；未验证夹具、檩条、防水、荷载与通道。",
        "整栋静态模型，尚无网页建筑参数化和屋面自动排布。"
      ],
      "sources": [
        "pnnl-pv"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "pitched-building-overview",
          "title": "金属双坡屋顶建筑整体",
          "parts": [],
          "note": "显示完整资产并说明限制。"
        },
        {
          "id": "pitched-building-shell",
          "title": "建筑外壳与基础",
          "parts": [
            "shell"
          ],
          "note": "可见建筑体量，不包含结构配筋或承载模型。"
        },
        {
          "id": "pitched-building-windows",
          "title": "窗洞与玻璃",
          "parts": [
            "windows"
          ],
          "note": "外观窗体，不代表完整墙体开洞或室内空间。"
        },
        {
          "id": "pitched-building-door",
          "title": "入口门与把手",
          "parts": [
            "door"
          ],
          "note": "仅外观，不验证疏散。"
        },
        {
          "id": "pitched-building-drainage",
          "title": "落水管",
          "parts": [
            "drainage"
          ],
          "note": "排水外观，未核验管径与排水能力。"
        },
        {
          "id": "pitched-building-roof",
          "title": "金属双坡屋面与锁边",
          "parts": [
            "roof"
          ],
          "note": "锁边与坡面均为示意，不能视为已适配夹具。"
        },
        {
          "id": "pitched-building-gable",
          "title": "山墙",
          "parts": [
            "gable"
          ],
          "note": "单面山墙几何，不是承重结构。"
        },
        {
          "id": "pitched-building-relation",
          "title": "构件关系",
          "parts": [
            "shell",
            "windows"
          ],
          "note": "多选聚焦只说明空间关系，不证明物理连接。"
        }
      ]
    },
    "provenance": {
      "sourceDirectory": "pv_3d_base_v1",
      "sha256": "ecfc9a307d6e9d0784a97ded45927c04ccfb9662a976e665254c46079fec3a44",
      "sourceInspection": "已读build.py与catalog，旧validation仅作为历史记录；本轮重新解析GLTF并测量外包络。"
    }
  },
  {
    "id": "rural-house",
    "name": "瓦屋顶户用建筑",
    "url": "assets/environments/rural-house.glb",
    "applicationAssetId": "rural-house",
    "summary": "复用现有静态资产，供单元素讲解与场地手动放置；素材可用不等于完整场景。",
    "parts": [
      {
        "id": "shell",
        "name": "房屋体量与基础",
        "match": [
          "House shell",
          "Foundation"
        ],
        "meaning": "房屋外形，不含结构和室内房间。"
      },
      {
        "id": "roof",
        "name": "瓦屋面与瓦垄",
        "match": [
          "Tile roof",
          "Tile roll",
          "Tile course"
        ],
        "meaning": "瓦面外观；没有瓦下挂钩与防水构造。"
      },
      {
        "id": "gable",
        "name": "山墙",
        "match": [
          "Gable"
        ],
        "meaning": "山墙薄面，不推导墙厚和结构。"
      },
      {
        "id": "windows",
        "name": "窗框玻璃与窗台",
        "match": [
          "Window frame",
          "Window glass",
          "Window mullion",
          "Window sill",
          "Side window"
        ],
        "meaning": "外观窗体。"
      },
      {
        "id": "entry",
        "name": "门与入口台阶",
        "match": [
          "Door"
        ],
        "meaning": "外观入口，不构成建筑规范验收。"
      }
    ],
    "interfaces": [
      {
        "id": "rural-house-reference",
        "name": "场景关联语义",
        "role": "semantic",
        "partId": "roof",
        "description": "仅关联到该部件讲解，不是实测锚点、施工定位或可自动吸附接口。"
      }
    ],
    "knowledge": {
      "principle": "户用光伏需结合具体屋面与用电场景。",
      "uses": [
        "单元素识别",
        "场景手动组合",
        "知识与视频候选素材"
      ],
      "cautions": [
        "仅教学可视化；未接正式知识库、视频生成或测算，不回写装机容量。",
        "本资产没有已安装组件或电气系统。",
        "瓦下挂钩、檩条定位、防水、承载及接地未验证；不可直接套用金属锁边夹具。"
      ],
      "sources": [
        "pnnl-pv"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "rural-house-overview",
          "title": "瓦屋顶户用建筑整体",
          "parts": [],
          "note": "显示完整资产并说明限制。"
        },
        {
          "id": "rural-house-shell",
          "title": "房屋体量与基础",
          "parts": [
            "shell"
          ],
          "note": "房屋外形，不含结构和室内房间。"
        },
        {
          "id": "rural-house-roof",
          "title": "瓦屋面与瓦垄",
          "parts": [
            "roof"
          ],
          "note": "瓦面外观；没有瓦下挂钩与防水构造。"
        },
        {
          "id": "rural-house-gable",
          "title": "山墙",
          "parts": [
            "gable"
          ],
          "note": "山墙薄面，不推导墙厚和结构。"
        },
        {
          "id": "rural-house-windows",
          "title": "窗框玻璃与窗台",
          "parts": [
            "windows"
          ],
          "note": "外观窗体。"
        },
        {
          "id": "rural-house-entry",
          "title": "门与入口台阶",
          "parts": [
            "entry"
          ],
          "note": "外观入口，不构成建筑规范验收。"
        },
        {
          "id": "rural-house-relation",
          "title": "构件关系",
          "parts": [
            "shell",
            "roof"
          ],
          "note": "多选聚焦只说明空间关系，不证明物理连接。"
        }
      ]
    },
    "provenance": {
      "sourceDirectory": "pv_installation_bases_v2",
      "sha256": "7be8904f642f35f066fccd906379bec70bc7a605bef026b01e49d2a8d9c7dfa6",
      "sourceInspection": "已读build.py与catalog，旧validation仅作为历史记录；本轮重新解析GLTF并测量外包络。"
    }
  },
  {
    "id": "ground-mount",
    "name": "地面固定支架",
    "url": "assets/environments/ground-mount.glb",
    "applicationAssetId": "ground-mount",
    "summary": "复用现有静态资产，供单元素讲解与场地手动放置；素材可用不等于完整场景。",
    "parts": [
      {
        "id": "rails",
        "name": "组件承托导轨",
        "match": [
          "Module bearing rail"
        ],
        "meaning": "可见承托轨，未和本批组件完成挂接。"
      },
      {
        "id": "rafters",
        "name": "斜梁与斜撑",
        "match": [
          "Inclined rafter",
          "Diagonal brace"
        ],
        "meaning": "静态几何支撑，不代表抗风或抗雪设计。"
      },
      {
        "id": "legs",
        "name": "立柱与底板",
        "match": [
          "Leg",
          "Foot plate"
        ],
        "meaning": "可见柱脚，不代表锚栓设计。"
      },
      {
        "id": "footings",
        "name": "基础块",
        "match": [
          "Foundation"
        ],
        "meaning": "基础外观，未考虑地勘和埋深。"
      },
      {
        "id": "clamps",
        "name": "压块与紧固件",
        "match": [
          "Module end clamp",
          "Hex fastener"
        ],
        "meaning": "可见压块，不表示夹持真实背框成功。"
      }
    ],
    "interfaces": [
      {
        "id": "ground-mount-reference",
        "name": "场景关联语义",
        "role": "semantic",
        "partId": "rails",
        "description": "仅关联到该部件讲解，不是实测锚点、施工定位或可自动吸附接口。"
      }
    ],
    "knowledge": {
      "principle": "地面支架用于支撑光伏组件。",
      "uses": [
        "单元素识别",
        "场景手动组合",
        "知识与视频候选素材"
      ],
      "cautions": [
        "仅教学可视化；未接正式知识库、视频生成或测算，不回写装机容量。",
        "未完成组件夹具适配、地形贴合、地基承载或完整碰撞核查。"
      ],
      "sources": [
        "pnnl-pv"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "ground-mount-overview",
          "title": "地面固定支架整体",
          "parts": [],
          "note": "显示完整资产并说明限制。"
        },
        {
          "id": "ground-mount-rails",
          "title": "组件承托导轨",
          "parts": [
            "rails"
          ],
          "note": "可见承托轨，未和本批组件完成挂接。"
        },
        {
          "id": "ground-mount-rafters",
          "title": "斜梁与斜撑",
          "parts": [
            "rafters"
          ],
          "note": "静态几何支撑，不代表抗风或抗雪设计。"
        },
        {
          "id": "ground-mount-legs",
          "title": "立柱与底板",
          "parts": [
            "legs"
          ],
          "note": "可见柱脚，不代表锚栓设计。"
        },
        {
          "id": "ground-mount-footings",
          "title": "基础块",
          "parts": [
            "footings"
          ],
          "note": "基础外观，未考虑地勘和埋深。"
        },
        {
          "id": "ground-mount-clamps",
          "title": "压块与紧固件",
          "parts": [
            "clamps"
          ],
          "note": "可见压块，不表示夹持真实背框成功。"
        },
        {
          "id": "ground-mount-relation",
          "title": "构件关系",
          "parts": [
            "rails",
            "rafters"
          ],
          "note": "多选聚焦只说明空间关系，不证明物理连接。"
        }
      ]
    },
    "provenance": {
      "sourceDirectory": "pv_installation_bases_v2",
      "sha256": "2d8f8e3156a6305d996954ea3b7b2b11ac6593d424c2ffc505d0af7ba6e72323",
      "sourceInspection": "已读build.py与catalog，旧validation仅作为历史记录；本轮重新解析GLTF并测量外包络。"
    }
  },
  {
    "id": "tracker-concept",
    "name": "单轴跟踪支架概念",
    "url": "assets/environments/tracker-concept.glb",
    "applicationAssetId": "tracker-concept",
    "summary": "复用现有静态资产，供单元素讲解与场地手动放置；素材可用不等于完整场景。",
    "parts": [
      {
        "id": "footings",
        "name": "基础与立柱",
        "match": [
          "Concrete footing",
          "Pile"
        ],
        "meaning": "仅静态基础和立柱。"
      },
      {
        "id": "bearings",
        "name": "轴承座",
        "match": [
          "Bearing housing"
        ],
        "meaning": "可见座体，不含真实轴承内部。"
      },
      {
        "id": "torque-tube",
        "name": "扭矩管",
        "match": [
          "Torque tube"
        ],
        "meaning": "结构概念，不验证强度。"
      },
      {
        "id": "purlins",
        "name": "横向支撑与压块",
        "match": [
          "Rotating purlin",
          "Module clamp"
        ],
        "meaning": "固定姿态，不是运动约束系统。"
      },
      {
        "id": "drive",
        "name": "驱动与电机外形",
        "match": [
          "Slew drive",
          "Motor"
        ],
        "meaning": "没有真实齿轮、电机内部或控制器。"
      }
    ],
    "interfaces": [
      {
        "id": "tracker-concept-reference",
        "name": "场景关联语义",
        "role": "semantic",
        "partId": "purlins",
        "description": "仅关联到该部件讲解，不是实测锚点、施工定位或可自动吸附接口。"
      }
    ],
    "knowledge": {
      "principle": "跟踪机构可改变组件朝向；当前资产仅展示概念构成。",
      "uses": [
        "单元素识别",
        "场景手动组合",
        "知识与视频候选素材"
      ],
      "cautions": [
        "仅教学可视化；未接正式知识库、视频生成或测算，不回写装机容量。",
        "源脚本固定约15度姿态；本页未实现太阳跟踪、回溯、避碰或风保护控制。",
        "未完成组件挂接、轴系运动和基础载荷验证。"
      ],
      "sources": [
        "pnnl-pv"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "tracker-concept-overview",
          "title": "单轴跟踪支架概念整体",
          "parts": [],
          "note": "显示完整资产并说明限制。"
        },
        {
          "id": "tracker-concept-footings",
          "title": "基础与立柱",
          "parts": [
            "footings"
          ],
          "note": "仅静态基础和立柱。"
        },
        {
          "id": "tracker-concept-bearings",
          "title": "轴承座",
          "parts": [
            "bearings"
          ],
          "note": "可见座体，不含真实轴承内部。"
        },
        {
          "id": "tracker-concept-torque-tube",
          "title": "扭矩管",
          "parts": [
            "torque-tube"
          ],
          "note": "结构概念，不验证强度。"
        },
        {
          "id": "tracker-concept-purlins",
          "title": "横向支撑与压块",
          "parts": [
            "purlins"
          ],
          "note": "固定姿态，不是运动约束系统。"
        },
        {
          "id": "tracker-concept-drive",
          "title": "驱动与电机外形",
          "parts": [
            "drive"
          ],
          "note": "没有真实齿轮、电机内部或控制器。"
        },
        {
          "id": "tracker-concept-relation",
          "title": "构件关系",
          "parts": [
            "footings",
            "bearings"
          ],
          "note": "多选聚焦只说明空间关系，不证明物理连接。"
        }
      ]
    },
    "provenance": {
      "sourceDirectory": "pv_installation_bases_v2",
      "sha256": "5e883704e04e606180d3c85783c94c0635aa7ce500abffba4b3451f7ebb04110",
      "sourceInspection": "已读build.py与catalog，旧validation仅作为历史记录；本轮重新解析GLTF并测量外包络。"
    }
  },
  {
    "id": "terrain",
    "name": "示意起伏地形",
    "url": "assets/environments/terrain.glb",
    "applicationAssetId": "terrain",
    "summary": "复用现有静态资产，供单元素讲解与场地手动放置；素材可用不等于完整场景。",
    "parts": [
      {
        "id": "surface",
        "name": "起伏地表",
        "match": [
          "Terrain patch"
        ],
        "meaning": "程序生成起伏，非测绘数据。"
      },
      {
        "id": "base",
        "name": "地形底座",
        "match": [
          "Terrain base"
        ],
        "meaning": "展示底座，不代表地层。"
      }
    ],
    "interfaces": [
      {
        "id": "terrain-reference",
        "name": "场景关联语义",
        "role": "semantic",
        "partId": "surface",
        "description": "仅关联到该部件讲解，不是实测锚点、施工定位或可自动吸附接口。"
      }
    ],
    "knowledge": {
      "principle": "地形用于表达场地起伏，不直接决定可建设容量。",
      "uses": [
        "单元素识别",
        "场景手动组合",
        "知识与视频候选素材"
      ],
      "cautions": [
        "仅教学可视化；未接正式知识库、视频生成或测算，不回写装机容量。",
        "不是测绘或GIS成果；未计算坡度限值、土方、地勘、水文和支架贴地。"
      ],
      "sources": [
        "pnnl-pv"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "terrain-overview",
          "title": "示意起伏地形整体",
          "parts": [],
          "note": "显示完整资产并说明限制。"
        },
        {
          "id": "terrain-surface",
          "title": "起伏地表",
          "parts": [
            "surface"
          ],
          "note": "程序生成起伏，非测绘数据。"
        },
        {
          "id": "terrain-base",
          "title": "地形底座",
          "parts": [
            "base"
          ],
          "note": "展示底座，不代表地层。"
        },
        {
          "id": "terrain-relation",
          "title": "构件关系",
          "parts": [
            "surface",
            "base"
          ],
          "note": "多选聚焦只说明空间关系，不证明物理连接。"
        }
      ]
    },
    "provenance": {
      "sourceDirectory": "pv_3d_base_v1",
      "sha256": "f1421557105e2cc8be2056e15f3bfcedb593f5684cfa5b8678d0d0c4fffde416",
      "sourceInspection": "已读build.py与catalog，旧validation仅作为历史记录；本轮重新解析GLTF并测量外包络。"
    }
  },
  {
    "id": "water",
    "name": "示意水面",
    "url": "assets/environments/water.glb",
    "applicationAssetId": "water",
    "summary": "复用现有静态资产，供单元素讲解与场地手动放置；素材可用不等于完整场景。",
    "parts": [
      {
        "id": "volume",
        "name": "水体示意块",
        "match": [
          "Water volume"
        ],
        "meaning": "有限厚度显示块，不代表水深。"
      },
      {
        "id": "glints",
        "name": "水面高光线",
        "match": [
          "Surface glint"
        ],
        "meaning": "视觉高光，不是电缆或水流路径。"
      }
    ],
    "interfaces": [
      {
        "id": "water-reference",
        "name": "场景关联语义",
        "role": "semantic",
        "partId": "volume",
        "description": "仅关联到该部件讲解，不是实测锚点、施工定位或可自动吸附接口。"
      }
    ],
    "knowledge": {
      "principle": "水面场景需区分视觉表面与真实水位、水深条件。",
      "uses": [
        "单元素识别",
        "场景手动组合",
        "知识与视频候选素材"
      ],
      "cautions": [
        "仅教学可视化；未接正式知识库、视频生成或测算，不回写装机容量。",
        "未模拟水位、波浪、水流、淹没风险及生态条件。"
      ],
      "sources": [
        "worldbank-floating"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "water-overview",
          "title": "示意水面整体",
          "parts": [],
          "note": "显示完整资产并说明限制。"
        },
        {
          "id": "water-volume",
          "title": "水体示意块",
          "parts": [
            "volume"
          ],
          "note": "有限厚度显示块，不代表水深。"
        },
        {
          "id": "water-glints",
          "title": "水面高光线",
          "parts": [
            "glints"
          ],
          "note": "视觉高光，不是电缆或水流路径。"
        },
        {
          "id": "water-relation",
          "title": "构件关系",
          "parts": [
            "volume",
            "glints"
          ],
          "note": "多选聚焦只说明空间关系，不证明物理连接。"
        }
      ]
    },
    "provenance": {
      "sourceDirectory": "pv_3d_base_v1",
      "sha256": "d0224d0c882d188bb4c96e52b96ad532934bf29b05d2b5026e3d16335715c046",
      "sourceInspection": "已读build.py与catalog，旧validation仅作为历史记录；本轮重新解析GLTF并测量外包络。"
    }
  },
  {
    "id": "floating-mount",
    "name": "浮体支架示意",
    "url": "assets/environments/floating-mount.glb",
    "applicationAssetId": "floating-mount",
    "summary": "复用现有静态资产，供单元素讲解与场地手动放置；素材可用不等于完整场景。",
    "parts": [
      {
        "id": "pontoons",
        "name": "浮筒与盖板",
        "match": [
          "HDPE pontoon",
          "Pontoon cap"
        ],
        "meaning": "四个浮筒外观；名称和材质不代表HDPE认证或浮力。"
      },
      {
        "id": "base-rails",
        "name": "底部导轨",
        "match": [
          "Base rail"
        ],
        "meaning": "示意承托结构。"
      },
      {
        "id": "bearing-rails",
        "name": "组件承托轨",
        "match": [
          "Module bearing rail"
        ],
        "meaning": "尚未适配具体组件。"
      },
      {
        "id": "supports",
        "name": "后撑与横梁",
        "match": [
          "Rear support",
          "Cross rail"
        ],
        "meaning": "静态杆件，不代表完整浮式系统。"
      }
    ],
    "interfaces": [
      {
        "id": "floating-mount-reference",
        "name": "场景关联语义",
        "role": "semantic",
        "partId": "bearing-rails",
        "description": "仅关联到该部件讲解，不是实测锚点、施工定位或可自动吸附接口。"
      }
    ],
    "knowledge": {
      "principle": "浮式光伏需要浮体、支承以及锚固系泊等配套。",
      "uses": [
        "单元素识别",
        "场景手动组合",
        "知识与视频候选素材"
      ],
      "cautions": [
        "仅教学可视化；未接正式知识库、视频生成或测算，不回写装机容量。",
        "缺少系泊、锚固、浮体连接和岸上过渡；未验证浮力、稳性、水位或波浪。",
        "本模型不是可部署漂浮阵列；没有组件挂接或电气安全验证。"
      ],
      "sources": [
        "worldbank-floating"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "floating-mount-overview",
          "title": "浮体支架示意整体",
          "parts": [],
          "note": "显示完整资产并说明限制。"
        },
        {
          "id": "floating-mount-pontoons",
          "title": "浮筒与盖板",
          "parts": [
            "pontoons"
          ],
          "note": "四个浮筒外观；名称和材质不代表HDPE认证或浮力。"
        },
        {
          "id": "floating-mount-base-rails",
          "title": "底部导轨",
          "parts": [
            "base-rails"
          ],
          "note": "示意承托结构。"
        },
        {
          "id": "floating-mount-bearing-rails",
          "title": "组件承托轨",
          "parts": [
            "bearing-rails"
          ],
          "note": "尚未适配具体组件。"
        },
        {
          "id": "floating-mount-supports",
          "title": "后撑与横梁",
          "parts": [
            "supports"
          ],
          "note": "静态杆件，不代表完整浮式系统。"
        },
        {
          "id": "floating-mount-relation",
          "title": "构件关系",
          "parts": [
            "pontoons",
            "base-rails"
          ],
          "note": "多选聚焦只说明空间关系，不证明物理连接。"
        }
      ]
    },
    "provenance": {
      "sourceDirectory": "pv_3d_base_v1",
      "sha256": "30afbad4b08b4899d3145affc83f1c5209144f72ff66fdea2b67d41c8d18e390",
      "sourceInspection": "已读build.py与catalog，旧validation仅作为历史记录；本轮重新解析GLTF并测量外包络。"
    }
  }
];
export const extraSiteAssets={
  "flat-building": {
    "name": "平屋顶建筑",
    "url": "assets/environments/flat-building.glb",
    "size": [
      10.300000190734863,
      6.949999809265137,
      8.335000194960761
    ],
    "sizeCoordinateSystem": "GLTF world X/Y/Z; Y up; metre",
    "sizeScope": "包含外挑构件的真实静态网格外包络，不是建筑长宽层高参数。",
    "epsilonApplied": false
  },
  "pitched-building": {
    "name": "金属双坡屋顶建筑",
    "url": "assets/environments/pitched-building.glb",
    "size": [
      10.5,
      8.179126313641298,
      8.530939755555671
    ],
    "sizeCoordinateSystem": "GLTF world X/Y/Z; Y up; metre",
    "sizeScope": "包含外挑构件的真实静态网格外包络，不是建筑长宽层高参数。",
    "epsilonApplied": false
  },
  "rural-house": {
    "name": "瓦屋顶户用建筑",
    "url": "assets/environments/rural-house.glb",
    "size": [
      7.599999904632568,
      6.875823206775796,
      6.041495596898081
    ],
    "sizeCoordinateSystem": "GLTF world X/Y/Z; Y up; metre",
    "sizeScope": "包含外挑构件的真实静态网格外包络，不是建筑长宽层高参数。",
    "epsilonApplied": false
  },
  "ground-mount": {
    "name": "地面固定支架",
    "url": "assets/environments/ground-mount.glb",
    "size": [
      1.2999999523162842,
      2.145780677420952,
      2.2579213186690237
    ],
    "sizeCoordinateSystem": "GLTF world X/Y/Z; Y up; metre",
    "sizeScope": "包含外挑构件的真实静态网格外包络，不是建筑长宽层高参数。",
    "epsilonApplied": false
  },
  "tracker-concept": {
    "name": "单轴跟踪支架概念",
    "url": "assets/environments/tracker-concept.glb",
    "size": [
      5.199999809265137,
      1.8329491754993796,
      2.2500974713244233
    ],
    "sizeCoordinateSystem": "GLTF world X/Y/Z; Y up; metre",
    "sizeScope": "包含外挑构件的真实静态网格外包络，不是建筑长宽层高参数。",
    "epsilonApplied": false
  },
  "terrain": {
    "name": "示意起伏地形",
    "url": "assets/environments/terrain.glb",
    "size": [
      16,
      2.004455327987671,
      12
    ],
    "sizeCoordinateSystem": "GLTF world X/Y/Z; Y up; metre",
    "sizeScope": "包含外挑构件的真实静态网格外包络，不是建筑长宽层高参数。",
    "epsilonApplied": false
  },
  "water": {
    "name": "示意水面",
    "url": "assets/environments/water.glb",
    "size": [
      12,
      0.35450018131363836,
      9
    ],
    "sizeCoordinateSystem": "GLTF world X/Y/Z; Y up; metre",
    "sizeScope": "包含外挑构件的真实静态网格外包络，不是建筑长宽层高参数。",
    "epsilonApplied": false
  },
  "floating-mount": {
    "name": "浮体支架示意",
    "url": "assets/environments/floating-mount.glb",
    "size": [
      2.199999988079071,
      0.8056184906520083,
      2.25
    ],
    "sizeCoordinateSystem": "GLTF world X/Y/Z; Y up; metre",
    "sizeScope": "包含外挑构件的真实静态网格外包络，不是建筑长宽层高参数。",
    "epsilonApplied": false
  }
};
export const applicationCases=[
  {
    "id": "residential",
    "name": "户用光伏",
    "status": "assets-available-not-assembled",
    "statusLabel": "素材可用，场景挂接未验证",
    "availableAssetIds": [
      "rural-house"
    ],
    "verified": [
      "实际GLTF加载与唯一部件分组",
      "世界坐标静态外包络测量",
      "源资产SHA256一致"
    ],
    "missing": [
      "瓦屋面挂钩与组件挂接",
      "建筑承载和防水",
      "逆变器、线路与并网完整组合"
    ],
    "description": "本批提供素材和手动布置入口，不提供已验收完整应用场景。"
  },
  {
    "id": "commercial",
    "name": "工商业屋顶光伏",
    "status": "assets-available-not-assembled",
    "statusLabel": "素材可用，场景挂接未验证",
    "availableAssetIds": [
      "flat-building",
      "pitched-building"
    ],
    "verified": [
      "实际GLTF加载与唯一部件分组",
      "世界坐标静态外包络测量",
      "源资产SHA256一致"
    ],
    "missing": [
      "建筑屋面与支架真实挂接",
      "承载、防水、通道和遮挡验证",
      "整栋建筑自动排布"
    ],
    "description": "本批提供素材和手动布置入口，不提供已验收完整应用场景。V13仅为参考平面的小型组件/逆变器组合，不是本建筑屋面系统。",
    "referenceUrl": "application.html"
  },
  {
    "id": "ground",
    "name": "地面光伏",
    "status": "assets-available-not-assembled",
    "statusLabel": "素材可用，场景挂接未验证",
    "availableAssetIds": [
      "terrain",
      "ground-mount",
      "tracker-concept"
    ],
    "verified": [
      "实际GLTF加载与唯一部件分组",
      "世界坐标静态外包络测量",
      "源资产SHA256一致"
    ],
    "missing": [
      "地形贴地与基础承载",
      "组件压块与导轨挂接",
      "跟踪运动与避碰",
      "完整阵列与电气组合"
    ],
    "description": "本批提供素材和手动布置入口，不提供已验收完整应用场景。"
  },
  {
    "id": "floating",
    "name": "水面光伏",
    "status": "assets-available-not-assembled",
    "statusLabel": "素材可用，场景挂接未验证",
    "availableAssetIds": [
      "water",
      "floating-mount"
    ],
    "verified": [
      "实际GLTF加载与唯一部件分组",
      "世界坐标静态外包络测量",
      "源资产SHA256一致"
    ],
    "missing": [
      "组件与浮体支架挂接",
      "浮力、稳性与浮体连接",
      "水位、波浪、水深",
      "锚固、系泊与岸上过渡",
      "水面电气安全"
    ],
    "description": "本批提供素材和手动布置入口，不提供已验收完整应用场景。"
  }
];
