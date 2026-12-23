export const storageCatalog=[
  {
    "id": "storage-cell",
    "name": "方形电芯",
    "url": "assets/storage-cells/cell-exterior.glb",
    "detailUrl": "assets/storage-cells/cell-internal.glb",
    "summary": "电芯是电化学储能单元。",
    "parts": [
      {
        "id": "ext-shell",
        "name": "电芯壳体",
        "match": [
          "Cell bottom",
          "Cell face",
          "Cell side"
        ],
        "meaning": "电芯壳体，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-lid",
        "name": "电芯上盖",
        "match": [
          "Cell lid"
        ],
        "meaning": "电芯上盖，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-positive",
        "name": "正极柱与绝缘外观",
        "match": [
          "Cell positive"
        ],
        "meaning": "正极柱与绝缘外观，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-negative",
        "name": "负极柱与绝缘外观",
        "match": [
          "Cell negative"
        ],
        "meaning": "负极柱与绝缘外观，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-vent",
        "name": "泄压区外观",
        "match": [
          "Cell vent"
        ],
        "meaning": "泄压区外观，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "int-a",
        "name": "电极层A示意",
        "match": [
          "Active layer A"
        ],
        "meaning": "电极层A示意，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      },
      {
        "id": "int-separator",
        "name": "隔离层示意",
        "match": [
          "Separator"
        ],
        "meaning": "隔离层示意，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      },
      {
        "id": "int-b",
        "name": "电极层B示意",
        "match": [
          "Active layer B"
        ],
        "meaning": "电极层B示意，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      }
    ],
    "shellPartIds": [
      "ext-lid"
    ],
    "shellMatch": [
      "Cell face",
      "Cell side"
    ],
    "ports": [
      {
        "id": "dc-positive",
        "name": "直流正极 +",
        "domain": "DC",
        "polarity": "positive",
        "node": "Cell positive terminal",
        "surface": "maxY",
        "position": [
          -0.04,
          0.215,
          0
        ],
        "normal": [
          0,
          1,
          0
        ],
        "scope": "教学端子几何面中心，非真实额定或厂家针脚定义",
        "sourcePolarity": "+"
      },
      {
        "id": "dc-negative",
        "name": "直流负极 −",
        "domain": "DC",
        "polarity": "negative",
        "node": "Cell negative terminal",
        "surface": "maxY",
        "position": [
          0.04,
          0.215,
          0
        ],
        "normal": [
          0,
          1,
          0
        ],
        "scope": "教学端子几何面中心，非真实额定或厂家针脚定义",
        "sourcePolarity": "-"
      }
    ],
    "knowledge": {
      "principle": "电芯是电化学储能单元。",
      "cautions": [
        "所有数量/尺寸/着色仅教学，额定电压、容量、电流、化学体系未指定。",
        "没有绘制真实串并连接、采样线束或电气回路，不能从数量推算电压。",
        "安全、热管理、绝缘、碰撞/挤压、泄压及消防未验，不提供施工方案。",
        "外观和内部同原点；进入单设备才加载内部，场景不加载全部电芯。"
      ],
      "sources": [
        "ema-ess",
        "catl-hierarchy"
      ],
      "uses": [
        "设备层级与主要组成科普",
        "代码视频/知识候选资源"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "outside",
          "title": "先认识外观与端口",
          "parts": [
            "ext-shell",
            "ext-lid",
            "ext-positive",
            "ext-negative",
            "ext-vent"
          ],
          "note": "不推断额定参数"
        },
        {
          "id": "inside",
          "title": "按需进入内部",
          "parts": [
            "int-a",
            "int-separator",
            "int-b"
          ],
          "note": "内部为独立资源，数量仅教学"
        }
      ]
    }
  },
  {
    "id": "storage-module",
    "name": "电池模组",
    "url": "assets/storage-cells/module-exterior.glb",
    "detailUrl": "assets/storage-cells/module-internal.glb",
    "summary": "模组组织多个电芯并提供机械和接口边界。",
    "parts": [
      {
        "id": "ext-frame",
        "name": "模组基座与端框",
        "match": [
          "Module base",
          "Module end frame",
          "Module side panel"
        ],
        "meaning": "模组基座与端框，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-lid",
        "name": "模组可隐藏上盖",
        "match": [
          "Module removable lid"
        ],
        "meaning": "模组可隐藏上盖，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-positive",
        "name": "模组正极端子",
        "match": [
          "Module positive"
        ],
        "meaning": "模组正极端子，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-negative",
        "name": "模组负极端子",
        "match": [
          "Module negative"
        ],
        "meaning": "模组负极端子，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-communication",
        "name": "模组通信接口",
        "match": [
          "Module communication"
        ],
        "meaning": "模组通信接口，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-handles",
        "name": "前把手",
        "match": [
          "Module front handle"
        ],
        "meaning": "前把手，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "int-cells",
        "name": "8个简化电芯实例",
        "match": [
          "Internal cell"
        ],
        "meaning": "8个简化电芯实例，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      },
      {
        "id": "int-board",
        "name": "采样板、支柱与器件外观",
        "match": [
          "Sampling board"
        ],
        "meaning": "采样板、支柱与器件外观，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      }
    ],
    "shellPartIds": [
      "ext-lid"
    ],
    "shellMatch": [
      "Module side panel",
      "Module end frame"
    ],
    "ports": [
      {
        "id": "dc-positive",
        "name": "直流正极 +",
        "domain": "DC",
        "polarity": "positive",
        "node": "Module positive terminal",
        "surface": "maxZ",
        "position": [
          -0.2,
          0.14,
          0.142
        ],
        "normal": [
          0,
          0,
          1
        ],
        "scope": "教学端子几何面中心，非真实额定或厂家针脚定义",
        "sourcePolarity": "+"
      },
      {
        "id": "dc-negative",
        "name": "直流负极 −",
        "domain": "DC",
        "polarity": "negative",
        "node": "Module negative terminal",
        "surface": "maxZ",
        "position": [
          -0.1,
          0.14,
          0.142
        ],
        "normal": [
          0,
          0,
          1
        ],
        "scope": "教学端子几何面中心，非真实额定或厂家针脚定义",
        "sourcePolarity": "-"
      },
      {
        "id": "communication",
        "name": "通信（协议未定）",
        "domain": "COMM",
        "polarity": null,
        "node": "Module communication socket",
        "surface": "maxZ",
        "position": [
          0.14,
          0.14,
          0.132
        ],
        "normal": [
          0,
          0,
          1
        ],
        "scope": "仅接口位置，未指定协议、线序或可接线规格",
        "sourcePolarity": null
      }
    ],
    "knowledge": {
      "principle": "模组组织多个电芯并提供机械和接口边界。",
      "cautions": [
        "所有数量/尺寸/着色仅教学，额定电压、容量、电流、化学体系未指定。",
        "没有绘制真实串并连接、采样线束或电气回路，不能从数量推算电压。",
        "安全、热管理、绝缘、碰撞/挤压、泄压及消防未验，不提供施工方案。",
        "外观和内部同原点；进入单设备才加载内部，场景不加载全部电芯。"
      ],
      "sources": [
        "ema-ess",
        "catl-hierarchy"
      ],
      "uses": [
        "设备层级与主要组成科普",
        "代码视频/知识候选资源"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "outside",
          "title": "先认识外观与端口",
          "parts": [
            "ext-frame",
            "ext-lid",
            "ext-positive",
            "ext-negative",
            "ext-communication",
            "ext-handles"
          ],
          "note": "不推断额定参数"
        },
        {
          "id": "inside",
          "title": "按需进入内部",
          "parts": [
            "int-cells",
            "int-board"
          ],
          "note": "内部为独立资源，数量仅教学"
        }
      ]
    }
  },
  {
    "id": "storage-rack",
    "name": "电池簇架",
    "url": "assets/storage-cells/rack-exterior.glb",
    "summary": "簇架承托多个模组，并设置高压箱与BMS接口位置。",
    "parts": [
      {
        "id": "ext-modules",
        "name": "4个模组外观实例",
        "match": [
          "Rack module"
        ],
        "meaning": "4个模组外观实例，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-shelves",
        "name": "实际承托层板",
        "match": [
          "Rack shelf"
        ],
        "meaning": "实际承托层板，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-frame",
        "name": "立柱与顶梁",
        "match": [
          "Rack upright",
          "Rack top tie"
        ],
        "meaning": "立柱与顶梁，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-hvbox",
        "name": "高压箱外观",
        "match": [
          "High voltage box enclosure"
        ],
        "meaning": "高压箱外观，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-positive",
        "name": "簇正极端子",
        "match": [
          "Rack positive"
        ],
        "meaning": "簇正极端子，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-negative",
        "name": "簇负极端子",
        "match": [
          "Rack negative"
        ],
        "meaning": "簇负极端子，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-bms",
        "name": "BMS位置面板",
        "match": [
          "BMS front panel"
        ],
        "meaning": "BMS位置面板，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      },
      {
        "id": "ext-communication",
        "name": "簇通信接口",
        "match": [
          "Rack communication"
        ],
        "meaning": "簇通信接口，教学示意，不含厂家尺寸或认证。",
        "layer": "exterior"
      }
    ],
    "shellPartIds": [],
    "shellMatch": [],
    "ports": [
      {
        "id": "dc-positive",
        "name": "直流正极 +",
        "domain": "DC",
        "polarity": "positive",
        "node": "Rack positive terminal",
        "surface": "maxZ",
        "position": [
          -0.2,
          1.51,
          0.142
        ],
        "normal": [
          0,
          0,
          1
        ],
        "scope": "教学端子几何面中心，非真实额定或厂家针脚定义",
        "sourcePolarity": "+"
      },
      {
        "id": "dc-negative",
        "name": "直流负极 −",
        "domain": "DC",
        "polarity": "negative",
        "node": "Rack negative terminal",
        "surface": "maxZ",
        "position": [
          -0.1,
          1.51,
          0.142
        ],
        "normal": [
          0,
          0,
          1
        ],
        "scope": "教学端子几何面中心，非真实额定或厂家针脚定义",
        "sourcePolarity": "-"
      },
      {
        "id": "communication",
        "name": "通信（协议未定）",
        "domain": "COMM",
        "polarity": null,
        "node": "Rack communication socket",
        "surface": "maxZ",
        "position": [
          0.17,
          1.51,
          0.138
        ],
        "normal": [
          0,
          0,
          1
        ],
        "scope": "仅接口位置，未指定协议、线序或可接线规格",
        "sourcePolarity": null
      }
    ],
    "knowledge": {
      "principle": "簇架承托多个模组，并设置高压箱与BMS接口位置。",
      "cautions": [
        "所有数量/尺寸/着色仅教学，额定电压、容量、电流、化学体系未指定。",
        "没有绘制真实串并连接、采样线束或电气回路，不能从数量推算电压。",
        "安全、热管理、绝缘、碰撞/挤压、泄压及消防未验，不提供施工方案。",
        "外观和内部同原点；进入单设备才加载内部，场景不加载全部电芯。"
      ],
      "sources": [
        "ema-ess",
        "catl-hierarchy"
      ],
      "uses": [
        "设备层级与主要组成科普",
        "代码视频/知识候选资源"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "outside",
          "title": "先认识外观与端口",
          "parts": [
            "ext-modules",
            "ext-shelves",
            "ext-frame",
            "ext-hvbox",
            "ext-positive",
            "ext-negative",
            "ext-bms",
            "ext-communication"
          ],
          "note": "不推断额定参数"
        }
      ]
    }
  },
  {
    "id": "storage-cabinet",
    "name": "风冷储能电池柜（教学示意）",
    "url": "assets/storage-cabinet/cabinet.glb",
    "details": [
      {
        "url": "assets/storage-cabinet/cabinet-detail.glb"
      },
      {
        "url": "assets/storage-cells/rack-exterior.glb",
        "position": [
          0,
          0.1,
          0
        ]
      }
    ],
    "summary": "可拆门、柜壳、机架底板；独立资源显示空气通道、轴流风扇、温度和烟雾探测外观。电池簇是独立模型，不随外壳加载。",
    "parts": [
      {
        "id": "body",
        "name": "柜壳与地脚底座",
        "resource": "exterior",
        "match": [
          "Plinth",
          "Rack deck",
          "Side skin",
          "Rear panel",
          "Cabinet roof"
        ],
        "layer": "exterior",
        "meaning": "柜壳与地脚底座，仅教学几何与功能示意。"
      },
      {
        "id": "roof",
        "name": "顶部通风罩",
        "resource": "exterior",
        "match": [
          "Vent hood",
          "Roof vent rib"
        ],
        "layer": "exterior",
        "meaning": "顶部通风罩，仅教学几何与功能示意。"
      },
      {
        "id": "door",
        "name": "门板与操作面",
        "resource": "exterior",
        "match": [
          "Door shell",
          "Door accent",
          "Status window",
          "Status light",
          "Handle"
        ],
        "layer": "exterior",
        "meaning": "门板与操作面，仅教学几何与功能示意。"
      },
      {
        "id": "hinge",
        "name": "铰链与门框",
        "resource": "exterior",
        "match": [
          "Door jamb",
          "Hinge knuckle"
        ],
        "layer": "exterior",
        "meaning": "铰链与门框，仅教学几何与功能示意。"
      },
      {
        "id": "duct",
        "name": "风道和轴流风扇",
        "resource": "interior",
        "match": [
          "Fan duct",
          "Fan shroud",
          "Fan hub",
          "Fan blade"
        ],
        "layer": "interior",
        "meaning": "风道和轴流风扇，仅教学几何与功能示意。"
      },
      {
        "id": "smoke",
        "name": "烟雾探测概念件",
        "resource": "interior",
        "match": [
          "Smoke body",
          "Smoke intake slot"
        ],
        "layer": "interior",
        "meaning": "烟雾探测概念件，仅教学几何与功能示意。"
      },
      {
        "id": "temperature",
        "name": "温度探测概念件",
        "resource": "interior",
        "match": [
          "Temperature base",
          "Temperature probe"
        ],
        "layer": "interior",
        "meaning": "温度探测概念件，仅教学几何与功能示意。"
      },
      {
        "id": "rack-modules",
        "name": "4个模组外观实例",
        "match": [
          "Rack module"
        ],
        "meaning": "4个模组外观实例，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      },
      {
        "id": "rack-shelves",
        "name": "实际承托层板",
        "match": [
          "Rack shelf"
        ],
        "meaning": "实际承托层板，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      },
      {
        "id": "rack-frame",
        "name": "立柱与顶梁",
        "match": [
          "Rack upright",
          "Rack top tie"
        ],
        "meaning": "立柱与顶梁，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      },
      {
        "id": "rack-hvbox",
        "name": "高压箱外观",
        "match": [
          "High voltage box enclosure"
        ],
        "meaning": "高压箱外观，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      },
      {
        "id": "rack-positive",
        "name": "簇正极端子",
        "match": [
          "Rack positive"
        ],
        "meaning": "簇正极端子，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      },
      {
        "id": "rack-negative",
        "name": "簇负极端子",
        "match": [
          "Rack negative"
        ],
        "meaning": "簇负极端子，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      },
      {
        "id": "rack-bms",
        "name": "BMS位置面板",
        "match": [
          "BMS front panel"
        ],
        "meaning": "BMS位置面板，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      },
      {
        "id": "rack-communication",
        "name": "簇通信接口",
        "match": [
          "Rack communication"
        ],
        "meaning": "簇通信接口，教学示意，不含厂家尺寸或认证。",
        "layer": "interior"
      }
    ],
    "shellPartIds": [
      "door"
    ],
    "shellMatch": [
      "Side skin",
      "Rear panel",
      "Cabinet roof"
    ],
    "anchors": [
      {
        "id": "rackSeat",
        "position": [
          0,
          0.1,
          0
        ],
        "axis": [
          0,
          1,
          0
        ],
        "role": "mechanical",
        "description": "机架示意原点对齐柜内底板顶面"
      },
      {
        "id": "doorPivot",
        "node": "Door hinge pivot",
        "position": [
          0.465,
          0.1,
          0.26
        ],
        "axis": [
          0,
          1,
          0
        ],
        "role": "mechanical",
        "description": "门绕竖轴向柜外打开；节点旋转同时带动把手、色板和灯窗"
      },
      {
        "id": "fanAssembly",
        "position": [
          0,
          1.866,
          -0.002
        ],
        "axis": [
          0,
          0,
          1
        ],
        "role": "thermal-concept",
        "description": "两风扇组内的语义中心；不是认证送风或排风接口"
      }
    ],
    "door": {
      "node": "Door_hinge_pivot",
      "axis": [
        0,
        1,
        0
      ],
      "maxDegrees": 90
    },
    "ports": [
      {
        "id": "rack-dc-positive",
        "name": "柜内簇 直流正极 +",
        "domain": "DC",
        "polarity": "positive",
        "node": "Rack positive terminal",
        "surface": "maxZ",
        "position": [
          -0.2,
          1.61,
          0.142
        ],
        "normal": [
          0,
          0,
          1
        ],
        "scope": "教学端子几何面中心，非真实额定或厂家针脚定义",
        "sourcePolarity": "+",
        "layer": "interior"
      },
      {
        "id": "rack-dc-negative",
        "name": "柜内簇 直流负极 −",
        "domain": "DC",
        "polarity": "negative",
        "node": "Rack negative terminal",
        "surface": "maxZ",
        "position": [
          -0.1,
          1.61,
          0.142
        ],
        "normal": [
          0,
          0,
          1
        ],
        "scope": "教学端子几何面中心，非真实额定或厂家针脚定义",
        "sourcePolarity": "-",
        "layer": "interior"
      },
      {
        "id": "rack-communication",
        "name": "柜内簇 通信（协议未定）",
        "domain": "COMM",
        "polarity": null,
        "node": "Rack communication socket",
        "surface": "maxZ",
        "position": [
          0.17,
          1.61,
          0.138
        ],
        "normal": [
          0,
          0,
          1
        ],
        "scope": "仅接口位置，未指定协议、线序或可接线规格",
        "sourcePolarity": null,
        "layer": "interior"
      }
    ],
    "knowledge": {
      "principle": "空气冷却用于转移热量；温度与烟雾探测分别提供观察信号，不等于已设抑制系统。",
      "uses": [
        "柜体构成与开门展示",
        "机架入柜层级",
        "热管理与探测要素科普"
      ],
      "cautions": [
        "平台、通风罩和传感器位置是教学视觉关系，不是气路/连续排风模拟",
        "无热负荷、控制阈值、消防布点、施工许可或标准符合性结论",
        "电力与通信不由无依据的柜壳虚构端口表达；实际采用机架配套资料"
      ],
      "sources": [
        "ema-ess-handbook"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "shell",
          "title": "认识柜体",
          "parts": [
            "body",
            "door",
            "roof"
          ],
          "note": "先展示外壳"
        },
        {
          "id": "detail",
          "title": "观察风冷和探测",
          "parts": [
            "duct",
            "smoke",
            "temperature"
          ],
          "note": "进入设备再载内部；演示不是工程气流"
        }
      ]
    },
    "interiorScope": "rack exterior only, no module/cell interiors loaded"
  },
  {
    "id": "storage-pcs",
    "name": "双向储能PCS",
    "url": "assets/storage-pcs/pcs-exterior.glb",
    "detailUrl": "assets/storage-pcs/pcs-interior.glb",
    "summary": "PCS承担电池直流侧与交流侧之间的双向功率转换。充电示意为AC→DC，放电示意为DC→AC；模型中的箭头仅讲解方向，不代表潮流计算。内部电容、功率桥和滤波器用于解释一般组成，并非厂家原理图。器件数量仅为讲解布局，不据此推定相数、桥臂连接或实际电气拓扑。",
    "parts": [
      {
        "id": "body",
        "name": "机柜与底座",
        "prefixes": [
          "PCS_left",
          "PCS_right",
          "PCS_back",
          "PCS_top",
          "PCS_bottom",
          "PCS_plinth",
          "PCS_port_panel"
        ],
        "layer": "exterior",
        "match": [
          "PCS_left",
          "PCS_right",
          "PCS_back",
          "PCS_top",
          "PCS_bottom",
          "PCS_plinth",
          "PCS_port_panel"
        ],
        "meaning": "机柜与底座，仅教学几何与功能示意。"
      },
      {
        "id": "door",
        "name": "前门与操作界面",
        "prefixes": [
          "PCS_door",
          "PCS_teal",
          "PCS_display",
          "PCS_label",
          "PCS_bidirectional",
          "PCS_handle",
          "PCS_louvre"
        ],
        "layer": "exterior",
        "match": [
          "PCS_door",
          "PCS_teal",
          "PCS_display",
          "PCS_label",
          "PCS_bidirectional",
          "PCS_handle",
          "PCS_louvre"
        ],
        "meaning": "前门与操作界面，仅教学几何与功能示意。"
      },
      {
        "id": "dc-link",
        "name": "直流母线电容与铜排",
        "prefixes": [
          "DC_bus",
          "Capacitor"
        ],
        "layer": "interior",
        "match": [
          "DC_bus",
          "Capacitor"
        ],
        "meaning": "直流母线电容与铜排，仅教学几何与功能示意。"
      },
      {
        "id": "power-bridge",
        "name": "功率半导体桥与散热器",
        "prefixes": [
          "Power_bridge",
          "Bridge_"
        ],
        "layer": "interior",
        "match": [
          "Power_bridge",
          "Bridge_"
        ],
        "meaning": "功率半导体桥与散热器，仅教学几何与功能示意。"
      },
      {
        "id": "filter",
        "name": "滤波磁性器件与绕组",
        "prefixes": [
          "Filter_"
        ],
        "layer": "interior",
        "match": [
          "Filter_"
        ],
        "meaning": "滤波磁性器件与绕组，仅教学几何与功能示意。"
      },
      {
        "id": "control",
        "name": "控制PCB",
        "prefixes": [
          "Control_",
          "Controller_"
        ],
        "layer": "interior",
        "match": [
          "Control_",
          "Controller_"
        ],
        "meaning": "控制PCB，仅教学几何与功能示意。"
      },
      {
        "id": "cooling",
        "name": "风扇与轴",
        "prefixes": [
          "Fan_"
        ],
        "layer": "interior",
        "match": [
          "Fan_"
        ],
        "meaning": "风扇与轴，仅教学几何与功能示意。"
      },
      {
        "id": "support",
        "name": "背板、层板与托架",
        "prefixes": [
          "PCS_internal",
          "PCS_shelf",
          "Shelf_bracket",
          "Backplate_mount"
        ],
        "layer": "interior",
        "match": [
          "PCS_internal",
          "PCS_shelf",
          "Shelf_bracket",
          "Backplate_mount"
        ],
        "meaning": "背板、层板与托架，仅教学几何与功能示意。"
      },
      {
        "id": "connectors",
        "name": "教学端子与接口面",
        "match": [
          "Socket_mount_pcs-dc-positive",
          "Socket_body_pcs-dc-positive",
          "Terminal_face_pcs-dc-positive",
          "Socket_mount_pcs-dc-negative",
          "Socket_body_pcs-dc-negative",
          "Terminal_face_pcs-dc-negative",
          "Socket_mount_pcs-ac",
          "Socket_body_pcs-ac",
          "Terminal_face_pcs-ac",
          "Socket_mount_pcs-pe",
          "Socket_body_pcs-pe",
          "Terminal_face_pcs-pe",
          "Socket_mount_pcs-comm",
          "Socket_body_pcs-comm",
          "Terminal_face_pcs-comm",
          "Polarity_mark",
          "Polarity_mark001"
        ],
        "layer": "exterior",
        "meaning": "几何定位明确，真实针脚/额定参数未知"
      }
    ],
    "shellPartIds": [
      "door"
    ],
    "shellMatch": [
      "PCS_left",
      "PCS_right",
      "PCS_back",
      "PCS_top"
    ],
    "ports": [
      {
        "id": "pcs-dc-positive",
        "name": "储能直流正端",
        "node": "PORT_pcs-dc-positive",
        "faceNode": "Terminal_face_pcs-dc-positive",
        "domain": "DC",
        "polarity": "positive",
        "normalAsset": [
          0,
          0,
          1
        ],
        "direction": "bidirectional",
        "ratedVoltage": null,
        "ratedCurrent": null,
        "pinoutVerified": false,
        "engineeringApproved": false,
        "source": "generated-teaching-interface",
        "position": [
          -0.2800000011920929,
          0.24500000476837158,
          0.37950000166893005
        ],
        "normal": [
          0,
          0,
          1
        ],
        "coordinateSystem": "asset-local"
      },
      {
        "id": "pcs-dc-negative",
        "name": "储能直流负端",
        "node": "PORT_pcs-dc-negative",
        "faceNode": "Terminal_face_pcs-dc-negative",
        "domain": "DC",
        "polarity": "negative",
        "normalAsset": [
          0,
          0,
          1
        ],
        "direction": "bidirectional",
        "ratedVoltage": null,
        "ratedCurrent": null,
        "pinoutVerified": false,
        "engineeringApproved": false,
        "source": "generated-teaching-interface",
        "position": [
          -0.14000000059604645,
          0.24500000476837158,
          0.37950000166893005
        ],
        "normal": [
          0,
          0,
          1
        ],
        "coordinateSystem": "asset-local"
      },
      {
        "id": "pcs-ac",
        "name": "交流束接口",
        "node": "PORT_pcs-ac",
        "faceNode": "Terminal_face_pcs-ac",
        "domain": "AC_BUNDLE",
        "polarity": null,
        "normalAsset": [
          0,
          0,
          1
        ],
        "direction": "bidirectional",
        "ratedVoltage": null,
        "ratedCurrent": null,
        "pinoutVerified": false,
        "engineeringApproved": false,
        "source": "generated-teaching-interface",
        "position": [
          0.06499999761581421,
          0.24500000476837158,
          0.37950000166893005
        ],
        "normal": [
          0,
          0,
          1
        ],
        "coordinateSystem": "asset-local"
      },
      {
        "id": "pcs-pe",
        "name": "保护导体示意接口",
        "node": "PORT_pcs-pe",
        "faceNode": "Terminal_face_pcs-pe",
        "domain": "PE",
        "polarity": null,
        "normalAsset": [
          0,
          0,
          1
        ],
        "direction": "unspecified",
        "ratedVoltage": null,
        "ratedCurrent": null,
        "pinoutVerified": false,
        "engineeringApproved": false,
        "source": "generated-teaching-interface",
        "position": [
          0.28999999165534973,
          0.24500000476837158,
          0.37950000166893005
        ],
        "normal": [
          0,
          0,
          1
        ],
        "coordinateSystem": "asset-local"
      },
      {
        "id": "pcs-comm",
        "name": "控制通信接口",
        "node": "PORT_pcs-comm",
        "faceNode": "Terminal_face_pcs-comm",
        "domain": "COMM",
        "polarity": null,
        "normalAsset": [
          0,
          0,
          1
        ],
        "direction": "unspecified",
        "ratedVoltage": null,
        "ratedCurrent": null,
        "pinoutVerified": false,
        "engineeringApproved": false,
        "source": "generated-teaching-interface",
        "position": [
          0.28999999165534973,
          1.5099999904632568,
          0.37950000166893005
        ],
        "normal": [
          0,
          0,
          1
        ],
        "coordinateSystem": "asset-local"
      }
    ],
    "knowledge": {
      "principle": "PCS承担电池直流侧与交流侧之间的双向功率转换。充电示意为AC→DC，放电示意为DC→AC；模型中的箭头仅讲解方向，不代表潮流计算。内部电容、功率桥和滤波器用于解释一般组成，并非厂家原理图。器件数量仅为讲解布局，不据此推定相数、桥臂连接或实际电气拓扑。",
      "uses": [
        "设备构成与双向能量转换科普",
        "知识卡与视频候选素材"
      ],
      "cautions": [
        "原创教学几何，不对应厂家产品、额定参数、真实针脚或工程安装",
        "并离网能力",
        "黑启动",
        "备电",
        "三相针脚分配",
        "保护配置",
        "额定参数",
        "隔离与绝缘合格",
        "教学域检查不代表真实协议、针脚或额定匹配，不能据此现场接线"
      ],
      "sources": [
        "EMA-ESS-2020",
        "Delta-ESS"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "body",
          "title": "外观与接口",
          "parts": [
            "body",
            "door",
            "connectors"
          ],
          "note": "不推断厂家针脚"
        },
        {
          "id": "inside",
          "title": "主要内部元件",
          "parts": [
            "dc-link",
            "power-bridge",
            "filter",
            "control",
            "cooling",
            "support"
          ],
          "note": "只讲一般组成，不是厂家电路图"
        }
      ]
    }
  },
  {
    "id": "storage-ems",
    "name": "EMS能量管理控制箱",
    "url": "assets/storage-pcs/ems-controller.glb",
    "summary": "EMS协调系统级运行策略与功率指令；不是电池保护器，也不直接承担主功率转换。通信协议和实际接线待产品确认。",
    "parts": [
      {
        "id": "housing",
        "name": "箱体与交互面板",
        "prefixes": [
          "EMS_"
        ],
        "layer": "exterior",
        "match": [
          "EMS_"
        ],
        "meaning": "箱体与交互面板，仅教学几何与功能示意。"
      },
      {
        "id": "connectors",
        "name": "教学端子与接口面",
        "match": [
          "Socket_mount_ems-comm",
          "Socket_body_ems-comm",
          "Terminal_face_ems-comm",
          "Socket_mount_ems-aux",
          "Socket_body_ems-aux",
          "Terminal_face_ems-aux"
        ],
        "layer": "exterior",
        "meaning": "几何定位明确，真实针脚/额定参数未知"
      }
    ],
    "shellPartIds": [],
    "shellMatch": [],
    "ports": [
      {
        "id": "ems-comm",
        "name": "调度通信示意",
        "node": "PORT_ems-comm",
        "faceNode": "Terminal_face_ems-comm",
        "domain": "COMM",
        "polarity": null,
        "normalAsset": [
          0,
          0,
          1
        ],
        "direction": "unspecified",
        "ratedVoltage": null,
        "ratedCurrent": null,
        "pinoutVerified": false,
        "engineeringApproved": false,
        "source": "generated-teaching-interface",
        "position": [
          -0.12999999523162842,
          0.03999999910593033,
          0.13950000703334808
        ],
        "normal": [
          0,
          0,
          1
        ],
        "coordinateSystem": "asset-local"
      },
      {
        "id": "ems-aux",
        "name": "辅助供电示意",
        "node": "PORT_ems-aux",
        "faceNode": "Terminal_face_ems-aux",
        "domain": "AUX",
        "polarity": null,
        "normalAsset": [
          0,
          0,
          1
        ],
        "direction": "unspecified",
        "ratedVoltage": null,
        "ratedCurrent": null,
        "pinoutVerified": false,
        "engineeringApproved": false,
        "source": "generated-teaching-interface",
        "position": [
          0.12999999523162842,
          0.03999999910593033,
          0.13950000703334808
        ],
        "normal": [
          0,
          0,
          1
        ],
        "coordinateSystem": "asset-local"
      }
    ],
    "knowledge": {
      "principle": "EMS协调系统级运行策略与功率指令；不是电池保护器，也不直接承担主功率转换。通信协议和实际接线待产品确认。",
      "uses": [
        "设备构成与双向能量转换科普",
        "知识卡与视频候选素材"
      ],
      "cautions": [
        "原创教学几何，不对应厂家产品、额定参数、真实针脚或工程安装",
        "教学域检查不代表真实协议、针脚或额定匹配，不能据此现场接线"
      ],
      "sources": [
        "EMA-ESS-2020"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "body",
          "title": "外观与接口",
          "parts": [
            "housing",
            "connectors"
          ],
          "note": "不推断厂家针脚"
        }
      ]
    }
  },
  {
    "id": "storage-bms",
    "name": "BMS采样控制件",
    "url": "assets/storage-pcs/bms-controller.glb",
    "summary": "BMS关注电池电压、温度与状态等监测及保护协同；采样束和通信线不能等同主功率线。外观仅为控制件示意，不承诺具体采样通道、电池串并数或保护功能。",
    "parts": [
      {
        "id": "base",
        "name": "支承底座与立柱",
        "prefixes": [
          "BMS_base",
          "BMS_standoff"
        ],
        "layer": "exterior",
        "match": [
          "BMS_base",
          "BMS_standoff"
        ],
        "meaning": "支承底座与立柱，仅教学几何与功能示意。"
      },
      {
        "id": "board",
        "name": "采样PCB与连接器",
        "prefixes": [
          "BMS_PCB",
          "BMS_monitor",
          "BMS_terminal"
        ],
        "layer": "exterior",
        "match": [
          "BMS_PCB",
          "BMS_monitor",
          "BMS_terminal"
        ],
        "meaning": "采样PCB与连接器，仅教学几何与功能示意。"
      },
      {
        "id": "connectors",
        "name": "教学端子与接口面",
        "match": [
          "Socket_mount_bms-comm",
          "Socket_body_bms-comm",
          "Terminal_face_bms-comm",
          "Socket_mount_bms-sense",
          "Socket_body_bms-sense",
          "Terminal_face_bms-sense"
        ],
        "layer": "exterior",
        "meaning": "几何定位明确，真实针脚/额定参数未知"
      }
    ],
    "shellPartIds": [],
    "shellMatch": [],
    "ports": [
      {
        "id": "bms-comm",
        "name": "BMS通信示意",
        "node": "PORT_bms-comm",
        "faceNode": "Terminal_face_bms-comm",
        "domain": "COMM",
        "polarity": null,
        "normalAsset": [
          0,
          0,
          1
        ],
        "direction": "unspecified",
        "ratedVoltage": null,
        "ratedCurrent": null,
        "pinoutVerified": false,
        "engineeringApproved": false,
        "source": "generated-teaching-interface",
        "position": [
          -0.07999999821186066,
          0.05400000140070915,
          0.09449999779462814
        ],
        "normal": [
          0,
          0,
          1
        ],
        "coordinateSystem": "asset-local"
      },
      {
        "id": "bms-sense",
        "name": "电芯采样示意束",
        "node": "PORT_bms-sense",
        "faceNode": "Terminal_face_bms-sense",
        "domain": "SENSE",
        "polarity": null,
        "normalAsset": [
          0,
          0,
          1
        ],
        "direction": "unspecified",
        "ratedVoltage": null,
        "ratedCurrent": null,
        "pinoutVerified": false,
        "engineeringApproved": false,
        "source": "generated-teaching-interface",
        "position": [
          0.07999999821186066,
          0.05400000140070915,
          0.09449999779462814
        ],
        "normal": [
          0,
          0,
          1
        ],
        "coordinateSystem": "asset-local"
      }
    ],
    "knowledge": {
      "principle": "BMS关注电池电压、温度与状态等监测及保护协同；采样束和通信线不能等同主功率线。外观仅为控制件示意，不承诺具体采样通道、电池串并数或保护功能。",
      "uses": [
        "设备构成与双向能量转换科普",
        "知识卡与视频候选素材"
      ],
      "cautions": [
        "原创教学几何，不对应厂家产品、额定参数、真实针脚或工程安装",
        "教学域检查不代表真实协议、针脚或额定匹配，不能据此现场接线"
      ],
      "sources": [
        "EMA-ESS-2020"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "body",
          "title": "外观与接口",
          "parts": [
            "base",
            "board",
            "connectors"
          ],
          "note": "不推断厂家针脚"
        }
      ]
    }
  }
];
export const storageSources=[
  {
    "id": "ema-ess",
    "title": "EMA Handbook for Energy Storage Systems (2020)",
    "url": "https://www.ema.gov.sg/content/dam/corporate/resources/educational-materials/handbook/handbook-pdfs/english/EMA-Resources-Educational-Materials-Handbook-Energy-Storage-Systems-20201022.pdf",
    "scope": "电池系统、BMS、PCS、EMS职责；本模型不复用其中数值或施工规范。"
  },
  {
    "id": "catl-hierarchy",
    "title": "CATL BESS Product Brochure (2020)",
    "url": "https://www.catl.com/en/uploads/1/file/public/202107/20210708175207_fl5p1gp1gs.pdf",
    "scope": "电芯/模组/簇和采样管理层级一般区别；非该厂家设备复刻或额定规格。"
  },
  {
    "id": "ema-ess-handbook",
    "title": "EMA Handbook for Energy Storage Systems",
    "url": "https://www.ema.gov.sg/content/dam/corporate/resources/educational-materials/handbook/handbook-pdfs/english/EMA-Resources-Educational-Materials-Handbook-Energy-Storage-Systems-20201022.pdf",
    "scope": "一般BTMS和探测概念，不支持本模型布局或尺寸。"
  },
  {
    "id": "EMA-ESS-2020",
    "title": "EMA Handbook for Energy Storage Systems",
    "url": "https://www.ema.gov.sg/content/dam/corporate/resources/educational-materials/handbook/handbook-pdfs/english/EMA-Resources-Educational-Materials-Handbook-Energy-Storage-Systems-20201022.pdf",
    "scope": "一般BESS子系统职责；不作为本模型接线与机械尺寸依据"
  },
  {
    "id": "Delta-ESS",
    "title": "Delta Energy Storage Systems",
    "url": "https://www.delta-singapore.com/en-SG/products/Energy-Storage-Systems/ALL/",
    "scope": "双向功率调节及站点控制的一般系统说明；未复制厂家几何、电路或额定值"
  }
];
