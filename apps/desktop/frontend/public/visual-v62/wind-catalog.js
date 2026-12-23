export const windCatalog=[
  {
    "id": "wind-exterior",
    "name": "带齿轮箱风机教学外观",
    "url": "assets/wind-turbine/wind-exterior.glb",
    "detailUrl": "assets/wind-turbine/wind-interior.glb",
    "parts": [
      {
        "id": "foundation",
        "name": "教学基础",
        "match": [
          "Foundation"
        ],
        "layer": "exterior",
        "meaning": "教学基础，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "tower",
        "name": "塔筒与法兰",
        "match": [
          "Tower tapered",
          "Tower base",
          "Tower top",
          "Tower segment",
          "Tower service"
        ],
        "layer": "exterior",
        "meaning": "塔筒与法兰，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "yaw",
        "name": "偏航支承",
        "match": [
          "Yaw bearing"
        ],
        "layer": "exterior",
        "meaning": "偏航支承，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "floor",
        "name": "机舱承重底板",
        "match": [
          "Nacelle structural"
        ],
        "layer": "exterior",
        "meaning": "机舱承重底板，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "shell",
        "name": "可移除机舱外壳",
        "match": [
          "Nacelle removable",
          "Nacelle front"
        ],
        "layer": "exterior",
        "meaning": "可移除机舱外壳，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "rotor",
        "name": "叶轮轮毂与叶根",
        "match": [
          "Rotor hub",
          "Rotor blade",
          "Blade root"
        ],
        "layer": "exterior",
        "meaning": "叶轮轮毂与叶根，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "shaft",
        "name": "外露主轴",
        "match": [
          "Rotor shaft"
        ],
        "layer": "exterior",
        "meaning": "外露主轴，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "sensor",
        "name": "风向传感示意",
        "match": [
          "Wind sensor",
          "Wind vane"
        ],
        "layer": "exterior",
        "meaning": "风向传感示意，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "terminal",
        "name": "教学发电机引下端子",
        "match": [
          "Terminal support",
          "Generator cable",
          "GEN AC"
        ],
        "layer": "exterior",
        "meaning": "教学发电机引下端子，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "bedplate",
        "name": "传动底架",
        "match": [
          "Drivetrain"
        ],
        "layer": "interior",
        "meaning": "传动底架，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "bearing",
        "name": "主轴承及支座",
        "match": [
          "Main bearing"
        ],
        "layer": "interior",
        "meaning": "主轴承及支座，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "lowshaft",
        "name": "低速主轴",
        "match": [
          "Low speed"
        ],
        "layer": "interior",
        "meaning": "低速主轴，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "gearbox",
        "name": "齿轮箱外壳与支座",
        "match": [
          "Gearbox foot",
          "Gearbox removable"
        ],
        "layer": "interior",
        "meaning": "齿轮箱外壳与支座，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "gears",
        "name": "齿轮原理件",
        "match": [
          "Gear core",
          "Gear tooth"
        ],
        "layer": "interior",
        "meaning": "齿轮原理件，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "output",
        "name": "输出轴与联轴器",
        "match": [
          "Gearbox output",
          "Shaft coupling"
        ],
        "layer": "interior",
        "meaning": "输出轴与联轴器，比例仅教学，不是厂家制造构造。"
      },
      {
        "id": "generator",
        "name": "永磁发电机定转子",
        "match": [
          "Generator support",
          "Generator stator",
          "Generator rotor",
          "Generator shaft",
          "Permanent magnet",
          "Stator winding"
        ],
        "layer": "interior",
        "meaning": "永磁发电机定转子，比例仅教学，不是厂家制造构造。"
      }
    ],
    "shellPartIds": [
      "shell"
    ],
    "ports": [
      {
        "id": "generator-ac",
        "name": "发电机交流教学引下端",
        "node": "GEN_AC_terminal_face",
        "faceNode": "GEN_AC_terminal_face",
        "face": {
          "axis": "y",
          "side": "max"
        },
        "domain": "GEN_VARIABLE_AC",
        "role": "source",
        "pairFamily": "YHC_WIND_GEN_AC_TEACHING_V1",
        "expectedWorldPosition": [
          0.22,
          0.4,
          0.532
        ],
        "expectedWorldNormal": [
          0,
          0,
          1
        ],
        "pinoutVerified": false,
        "scope": "派生教学端子；发电机至机舱/塔筒引下线未建模，不表示真实内部贯通"
      }
    ],
    "knowledge": {
      "principle": "本例选择齿轮箱、中速永磁发电机和全功率变流架构，不是直驱或双馈型。",
      "uses": [
        "外观识别",
        "传动与发电原理",
        "知识与视频候选素材"
      ],
      "cautions": [
        "8m塔顶和3.2m叶轮半径仅教学尺寸，非产品额定。",
        "齿轮不宣称真实级数、齿比或啮合；内部静态剖面，不按叶轮角模拟真实转速。",
        "支承/避塔检查不是全碰撞、风载、结构、地质或并网认证。",
        "完整引下电缆与现场接地未建；无额定电压/容量/针脚。"
      ],
      "sources": [
        "ABB-medium-speed",
        "ABB-ACS880-D",
        "DOE-components"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "overview",
          "title": "从叶轮到发电机",
          "parts": [
            "foundation",
            "tower",
            "yaw",
            "floor",
            "shell",
            "rotor",
            "shaft",
            "sensor",
            "terminal"
          ],
          "note": "教学镜头语义，未接视频引擎"
        },
        {
          "id": "overview",
          "title": "从叶轮到发电机",
          "parts": [
            "bedplate",
            "bearing",
            "lowshaft",
            "gearbox",
            "gears",
            "output",
            "generator"
          ],
          "note": "教学镜头语义，未接视频引擎"
        }
      ]
    },
    "motion": {
      "angleUnit": "degrees",
      "defaultRotorDeg": 0,
      "defaultYawDeg": 0,
      "yaw": {
        "node": "Yaw_assembly",
        "axisLocal": [
          0,
          1,
          0
        ]
      },
      "rotor": {
        "node": "Rotor_pivot",
        "axisLocal": [
          0,
          0,
          1
        ]
      },
      "interiorYaw": {
        "node": "Internal_yaw_assembly",
        "axisLocal": [
          0,
          1,
          0
        ]
      },
      "interiorRotation": "static-cutaway-no-gear-ratio"
    },
    "shellMatch": [
      "Gearbox removable"
    ]
  },
  {
    "id": "wind-converter",
    "name": "风电全功率变流柜（教学示意）",
    "summary": "限带齿轮箱的中速永磁发电机全功率架构。示意发电机侧变频交流，经机侧功率桥与DC环节，再由网侧桥与滤波送网。",
    "parts": [
      {
        "id": "shell",
        "name": "柜体、底座、顶和端子面板",
        "match": [
          "Wind plinth",
          "Wind deck",
          "Wind top",
          "Wind side skin",
          "Wind rear skin",
          "Wind gland apron"
        ],
        "layer": "exterior",
        "meaning": "柜体、底座、顶和端子面板，仅教学组成，不代表真实产品设计。"
      },
      {
        "id": "doors",
        "name": "独立检修门、百叶与五金",
        "match": [
          "Wind door",
          "Wind grille",
          "Wind louver"
        ],
        "layer": "exterior",
        "meaning": "独立检修门、百叶与五金，仅教学组成，不代表真实产品设计。"
      },
      {
        "id": "machine-port",
        "name": "发电机侧变频交流复合面",
        "match": [
          "Machine AC"
        ],
        "layer": "exterior",
        "meaning": "发电机侧变频交流复合面，仅教学组成，不代表真实产品设计。"
      },
      {
        "id": "grid-port",
        "name": "电网侧交流复合面",
        "match": [
          "Grid AC"
        ],
        "layer": "exterior",
        "meaning": "电网侧交流复合面，仅教学组成，不代表真实产品设计。"
      },
      {
        "id": "other-ports",
        "name": "PE和控制面分域",
        "match": [
          "Protective earth",
          "Control support",
          "Control face"
        ],
        "layer": "exterior",
        "meaning": "PE和控制面分域，仅教学组成，不代表真实产品设计。"
      },
      {
        "id": "frame",
        "name": "层板和内部支承",
        "match": [
          "Bay vertical frame",
          "Grounded bay rail",
          "Equipment shelf",
          "Shelf mounting cleat"
        ],
        "layer": "interior",
        "meaning": "层板和内部支承，仅教学组成，不代表真实产品设计。"
      },
      {
        "id": "machine",
        "name": "机侧功率桥",
        "match": [
          "Machine bridge"
        ],
        "layer": "interior",
        "meaning": "机侧功率桥，仅教学组成，不代表真实产品设计。"
      },
      {
        "id": "dc",
        "name": "直流环节电容组",
        "match": [
          "DC link"
        ],
        "layer": "interior",
        "meaning": "直流环节电容组，仅教学组成，不代表真实产品设计。"
      },
      {
        "id": "grid",
        "name": "网侧功率桥",
        "match": [
          "Grid bridge"
        ],
        "layer": "interior",
        "meaning": "网侧功率桥，仅教学组成，不代表真实产品设计。"
      },
      {
        "id": "filter",
        "name": "滤波磁件示意",
        "match": [
          "Filter"
        ],
        "layer": "interior",
        "meaning": "滤波磁件示意，仅教学组成，不代表真实产品设计。"
      },
      {
        "id": "control",
        "name": "控制板和支承托盘",
        "match": [
          "Control"
        ],
        "layer": "interior",
        "meaning": "控制板和支承托盘，仅教学组成，不代表真实产品设计。"
      }
    ],
    "ports": [
      {
        "id": "machine-ac",
        "name": "Machine AC",
        "node": "Machine AC face",
        "faceNode": "Machine AC face",
        "domain": "GEN_VARIABLE_AC",
        "role": "inlet",
        "pairFamily": "YHC_WIND_GEN_AC_TEACHING_V1",
        "position": [
          -0.72,
          0.238,
          0.396
        ],
        "normal": [
          0,
          0,
          1
        ],
        "face": {
          "axis": "z",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "pinout": null
      },
      {
        "id": "grid-ac",
        "name": "Grid AC",
        "node": "Grid AC face",
        "faceNode": "Grid AC face",
        "domain": "GRID_AC",
        "role": "outlet",
        "pairFamily": "YHC_WIND_GRID_AC_TEACHING_V1",
        "position": [
          0.69,
          0.238,
          0.396
        ],
        "normal": [
          0,
          0,
          1
        ],
        "face": {
          "axis": "z",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "pinout": null
      },
      {
        "id": "pe",
        "name": "Protective earth",
        "node": "Protective earth face",
        "faceNode": "Protective earth face",
        "domain": "PE",
        "role": "bond",
        "pairFamily": null,
        "position": [
          0.283,
          0.238,
          0.396
        ],
        "normal": [
          0,
          0,
          1
        ],
        "face": {
          "axis": "z",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "pinout": null
      },
      {
        "id": "control",
        "name": "Control",
        "node": "Control face",
        "faceNode": "Control face",
        "domain": "CONTROL",
        "role": "signal",
        "pairFamily": null,
        "position": [
          -0.228,
          0.238,
          0.396
        ],
        "normal": [
          0,
          0,
          1
        ],
        "face": {
          "axis": "z",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "pinout": null
      }
    ],
    "knowledge": {
      "principle": "全部发电功率经过变流器；机侧与网侧交流不直连，DC环节不作为场景外部馈线。",
      "uses": [
        "展示机侧功率级、直流环节、网侧功率级的功能关系",
        "区分机械传动、电力与控制域"
      ],
      "cautions": [
        "不是DFIG，不表示全部风机",
        "芯片拓扑、LCL元器件值、控制策略、端子相序、额定/电压兼容性一律未知",
        "滤波磁件仅局部外观，未建成完整LCL电路；无实物风冷或工程验证"
      ],
      "sources": [
        "abb-wind-medium",
        "abb-wind-system"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "outside",
          "title": "识别机侧与网侧交流入口",
          "parts": [
            "shell",
            "doors",
            "machine-port",
            "grid-port"
          ],
          "note": "无真实接头针脚。"
        },
        {
          "id": "inside",
          "title": "全功率经过机侧、DC和网侧",
          "parts": [
            "frame",
            "machine",
            "dc",
            "grid",
            "filter",
            "control"
          ],
          "note": "滤波磁件不是完整参数化LCL。"
        }
      ]
    },
    "shellPartIds": [
      "doors"
    ],
    "shellMatch": [
      "Wind side skin",
      "Wind rear skin",
      "Wind top"
    ],
    "url": "assets/wind-converter/wind-converter.glb",
    "detailUrl": "assets/wind-converter/wind-converter-interior.glb"
  }
];
export const windSources=[
  {
    "id": "ABB-medium-speed",
    "url": "https://new.abb.com/windpower/wind-power-generation/medium-speed-full-converter-electrical-drivetrain-package"
  },
  {
    "id": "ABB-ACS880-D",
    "url": "https://library.e.abb.com/public/234b1c2e9fa84f93a87be7b2be2b7996/EN_ACS880-77CC_77LC_87CC_87LC_SD_D_A4.pdf",
    "pages": "13–14"
  },
  {
    "id": "DOE-components",
    "url": "https://www.energy.gov/cmei/systems/explore-wind-turbine-text-version"
  },
  {
    "id": "abb-wind-medium",
    "title": "ABB Medium-speed full converter electrical drivetrain package",
    "url": "https://new.abb.com/windpower/wind-power-generation/medium-speed-full-converter-electrical-drivetrain-package",
    "scope": "支持所选架构存在，不支持模型尺寸。"
  },
  {
    "id": "abb-wind-system",
    "title": "ABB Wind turbine converters System description",
    "url": "https://library.e.abb.com/public/234b1c2e9fa84f93a87be7b2be2b7996/EN_ACS880-77CC_77LC_87CC_87LC_SD_D_A4.pdf",
    "scope": "一般机侧/网侧功能链，未复制厂商机械或具体线路。"
  }
];
