export const hvCatalog=[
  {
    "id": "transformer-exterior",
    "name": "单相两绕组芯式变压器教学外观",
    "url": "assets/hv-transformer/transformer-exterior.glb",
    "detailUrl": "assets/hv-transformer/transformer-interior.glb",
    "parts": [
      {
        "id": "base",
        "name": "结构底座",
        "match": [
          "Structural"
        ],
        "layer": "exterior",
        "meaning": "结构底座，仅原理示意"
      },
      {
        "id": "shell",
        "name": "可移除箱壁与开孔箱盖",
        "match": [
          "Removable",
          "Cover"
        ],
        "layer": "exterior",
        "meaning": "可移除箱壁与开孔箱盖，仅原理示意"
      },
      {
        "id": "primary-bush",
        "name": "一次侧两端套管",
        "match": [
          "Primary 1",
          "Primary 2"
        ],
        "layer": "exterior",
        "meaning": "一次侧两端套管，仅原理示意"
      },
      {
        "id": "secondary-bush",
        "name": "二次侧两端套管",
        "match": [
          "Secondary 1",
          "Secondary 2"
        ],
        "layer": "exterior",
        "meaning": "二次侧两端套管，仅原理示意"
      },
      {
        "id": "pe",
        "name": "外壳保护接地面",
        "match": [
          "PE"
        ],
        "layer": "exterior",
        "meaning": "外壳保护接地面，仅原理示意"
      },
      {
        "id": "support",
        "name": "铁芯支承",
        "match": [
          "Core support"
        ],
        "layer": "interior",
        "meaning": "铁芯支承，仅原理示意"
      },
      {
        "id": "core",
        "name": "闭合铁芯柱与轭",
        "match": [
          "Core lower",
          "Core upper",
          "Core limb"
        ],
        "layer": "interior",
        "meaning": "闭合铁芯柱与轭，仅原理示意"
      },
      {
        "id": "primary-coil",
        "name": "一次绕组与绝缘支承",
        "match": [
          "Primary insulating",
          "Primary winding",
          "Primary continuous"
        ],
        "layer": "interior",
        "meaning": "一次绕组与绝缘支承，仅原理示意"
      },
      {
        "id": "secondary-coil",
        "name": "二次绕组与绝缘支承",
        "match": [
          "Secondary insulating",
          "Secondary winding",
          "Secondary continuous"
        ],
        "layer": "interior",
        "meaning": "二次绕组与绝缘支承，仅原理示意"
      }
    ],
    "shellPartIds": [
      "shell"
    ],
    "ports": [
      {
        "id": "primary-1",
        "name": "一次侧教学端1",
        "node": "Primary_1_top_face",
        "faceNode": "Primary_1_top_face",
        "domain": "PRIMARY_AC",
        "role": "terminal",
        "pairFamily": "YHC_PRIMARY_AC_TEACHING_V1",
        "face": {
          "axis": "y",
          "side": "max"
        },
        "expectedWorldPosition": [
          -0.265,
          1.508,
          0.17
        ],
        "expectedWorldNormal": [
          0,
          1,
          0
        ],
        "ratingVerified": false,
        "scope": "单导体教学端面；不代表额定匹配/相序/厂家端子，变压器内部引线未建",
        "position": [
          -0.265,
          1.508,
          0.17
        ]
      },
      {
        "id": "primary-2",
        "name": "一次侧教学端2",
        "node": "Primary_2_top_face",
        "faceNode": "Primary_2_top_face",
        "domain": "PRIMARY_AC",
        "role": "terminal",
        "pairFamily": "YHC_PRIMARY_AC_TEACHING_V1",
        "face": {
          "axis": "y",
          "side": "max"
        },
        "expectedWorldPosition": [
          -0.265,
          1.508,
          -0.17
        ],
        "expectedWorldNormal": [
          0,
          1,
          0
        ],
        "ratingVerified": false,
        "scope": "单导体教学端面；不代表额定匹配/相序/厂家端子，变压器内部引线未建",
        "position": [
          -0.265,
          1.508,
          -0.17
        ]
      },
      {
        "id": "secondary-1",
        "name": "二次侧教学端1",
        "node": "Secondary_1_top_face",
        "faceNode": "Secondary_1_top_face",
        "domain": "SECONDARY_AC",
        "role": "terminal",
        "pairFamily": "YHC_SECONDARY_AC_TEACHING_V1",
        "face": {
          "axis": "y",
          "side": "max"
        },
        "expectedWorldPosition": [
          0.265,
          1.508,
          0.17
        ],
        "expectedWorldNormal": [
          0,
          1,
          0
        ],
        "ratingVerified": false,
        "scope": "单导体教学端面；不代表额定匹配/相序/厂家端子，变压器内部引线未建",
        "position": [
          0.265,
          1.508,
          0.17
        ]
      },
      {
        "id": "secondary-2",
        "name": "二次侧教学端2",
        "node": "Secondary_2_top_face",
        "faceNode": "Secondary_2_top_face",
        "domain": "SECONDARY_AC",
        "role": "terminal",
        "pairFamily": "YHC_SECONDARY_AC_TEACHING_V1",
        "face": {
          "axis": "y",
          "side": "max"
        },
        "expectedWorldPosition": [
          0.265,
          1.508,
          -0.17
        ],
        "expectedWorldNormal": [
          0,
          1,
          0
        ],
        "ratingVerified": false,
        "scope": "单导体教学端面；不代表额定匹配/相序/厂家端子，变压器内部引线未建",
        "position": [
          0.265,
          1.508,
          -0.17
        ]
      },
      {
        "id": "pe",
        "name": "保护接地语义端",
        "node": "PE_face",
        "faceNode": "PE_face",
        "domain": "PE",
        "role": "terminal",
        "pairFamily": "YHC_PE_TEACHING_V1",
        "face": {
          "axis": "y",
          "side": "max"
        },
        "expectedWorldPosition": [
          0.57,
          0.22,
          0
        ],
        "expectedWorldNormal": [
          1,
          0,
          0
        ],
        "ratingVerified": false,
        "scope": "单导体教学端面；不代表额定匹配/相序/厂家端子，变压器内部引线未建",
        "position": [
          0.57,
          0.22,
          0
        ]
      }
    ],
    "knowledge": {
      "principle": "两绕组通过共同闭合铁芯的磁通耦合而非直接导电；套管隔开中心导体和箱体，支柱仅支承并隔离母线。",
      "uses": [
        "构造识别",
        "磁耦合与绝缘示意",
        "候选知识与视频"
      ],
      "cautions": [
        "教学单相双柱分置绕组，不是厂家实际高压变压器设计。",
        "视觉9圈不代表匝数或变比，PRIMARY/SECONDARY不代表额定高低电压。",
        "内部引线、散热、油介质、分接与保护未建。",
        "套管绝缘孔与导体之间间隙仅几何，未校验耐压/爬电/短路热力。",
        "支柱底座与母线不是电气贯通。"
      ],
      "sources": [
        "core",
        "non-auto",
        "bushing",
        "post"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "explain",
          "title": "单相两绕组芯式变压器教学外观",
          "parts": [
            "base",
            "shell",
            "primary-bush",
            "secondary-bush",
            "pe"
          ],
          "note": "结构与知识候选；非视频引擎已集成"
        },
        {
          "id": "explain",
          "title": "闭合铁芯与隔离绕组原理",
          "parts": [
            "support",
            "core",
            "primary-coil",
            "secondary-coil"
          ],
          "note": "结构与知识候选；非视频引擎已集成"
        }
      ]
    }
  },
  {
    "id": "bushing",
    "name": "贯穿套管教学单元",
    "url": "assets/hv-transformer/bushing.glb",
    "detailUrl": null,
    "parts": [
      {
        "id": "insulation",
        "name": "套管绝缘孔与伞裙",
        "match": [
          "Bushing insulation",
          "Bushing shed"
        ],
        "layer": "exterior",
        "meaning": "套管绝缘孔与伞裙，仅原理示意"
      },
      {
        "id": "flange",
        "name": "套管安装法兰",
        "match": [
          "Bushing flange"
        ],
        "layer": "exterior",
        "meaning": "套管安装法兰，仅原理示意"
      },
      {
        "id": "conductor",
        "name": "中心贯穿导体与两端面",
        "match": [
          "Bushing conductor",
          "Bushing top",
          "Bushing bottom"
        ],
        "layer": "exterior",
        "meaning": "中心贯穿导体与两端面，仅原理示意"
      }
    ],
    "shellPartIds": [],
    "ports": [
      {
        "id": "top",
        "name": "套管上导体端",
        "node": "Bushing_top_face",
        "faceNode": "Bushing_top_face",
        "domain": "AC_CONDUCTOR",
        "role": "terminal",
        "pairFamily": "YHC_AC_CONDUCTOR_TEACHING_V1",
        "face": {
          "axis": "y",
          "side": "max"
        },
        "expectedWorldPosition": [
          0,
          0.436,
          0
        ],
        "expectedWorldNormal": [
          0,
          1,
          0
        ],
        "ratingVerified": false,
        "scope": "单导体教学端面；不代表额定匹配/相序/厂家端子，变压器内部引线未建",
        "position": [
          0,
          0.436,
          0
        ]
      },
      {
        "id": "bottom",
        "name": "套管下导体端",
        "node": "Bushing_bottom_face",
        "faceNode": "Bushing_bottom_face",
        "domain": "AC_CONDUCTOR",
        "role": "terminal",
        "pairFamily": "YHC_AC_CONDUCTOR_TEACHING_V1",
        "face": {
          "axis": "y",
          "side": "min"
        },
        "expectedWorldPosition": [
          0,
          0,
          0
        ],
        "expectedWorldNormal": [
          0,
          -1,
          0
        ],
        "ratingVerified": false,
        "scope": "单导体教学端面；不代表额定匹配/相序/厂家端子，变压器内部引线未建",
        "position": [
          0,
          0,
          0
        ]
      }
    ],
    "knowledge": {
      "principle": "两绕组通过共同闭合铁芯的磁通耦合而非直接导电；套管隔开中心导体和箱体，支柱仅支承并隔离母线。",
      "uses": [
        "构造识别",
        "磁耦合与绝缘示意",
        "候选知识与视频"
      ],
      "cautions": [
        "教学单相双柱分置绕组，不是厂家实际高压变压器设计。",
        "视觉9圈不代表匝数或变比，PRIMARY/SECONDARY不代表额定高低电压。",
        "内部引线、散热、油介质、分接与保护未建。",
        "套管绝缘孔与导体之间间隙仅几何，未校验耐压/爬电/短路热力。",
        "支柱底座与母线不是电气贯通。"
      ],
      "sources": [
        "core",
        "non-auto",
        "bushing",
        "post"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "explain",
          "title": "贯穿套管教学单元",
          "parts": [
            "insulation",
            "flange",
            "conductor"
          ],
          "note": "结构与知识候选；非视频引擎已集成"
        }
      ]
    }
  },
  {
    "id": "post-insulator",
    "name": "母线支柱绝缘子教学单元",
    "url": "assets/hv-transformer/post-insulator.glb",
    "detailUrl": null,
    "parts": [
      {
        "id": "post-base",
        "name": "支柱底座",
        "match": [
          "Post base"
        ],
        "layer": "exterior",
        "meaning": "支柱底座，仅原理示意"
      },
      {
        "id": "post-insulation",
        "name": "支柱绝缘与伞裙",
        "match": [
          "Post insulation",
          "Post shed"
        ],
        "layer": "exterior",
        "meaning": "支柱绝缘与伞裙，仅原理示意"
      },
      {
        "id": "post-top",
        "name": "顶帽与夹具",
        "match": [
          "Post top",
          "Busbar lower",
          "Busbar upper"
        ],
        "layer": "exterior",
        "meaning": "顶帽与夹具，仅原理示意"
      },
      {
        "id": "busbar",
        "name": "示意母排",
        "match": [
          "Busbar reference"
        ],
        "layer": "exterior",
        "meaning": "示意母排，仅原理示意"
      }
    ],
    "shellPartIds": [],
    "ports": [],
    "knowledge": {
      "principle": "两绕组通过共同闭合铁芯的磁通耦合而非直接导电；套管隔开中心导体和箱体，支柱仅支承并隔离母线。",
      "uses": [
        "构造识别",
        "磁耦合与绝缘示意",
        "候选知识与视频"
      ],
      "cautions": [
        "教学单相双柱分置绕组，不是厂家实际高压变压器设计。",
        "视觉9圈不代表匝数或变比，PRIMARY/SECONDARY不代表额定高低电压。",
        "内部引线、散热、油介质、分接与保护未建。",
        "套管绝缘孔与导体之间间隙仅几何，未校验耐压/爬电/短路热力。",
        "支柱底座与母线不是电气贯通。"
      ],
      "sources": [
        "core",
        "non-auto",
        "bushing",
        "post"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "explain",
          "title": "母线支柱绝缘子教学单元",
          "parts": [
            "post-base",
            "post-insulation",
            "post-top",
            "busbar"
          ],
          "note": "结构与知识候选；非视频引擎已集成"
        }
      ]
    }
  },
  {
    "id": "hv-disconnector",
    "name": "单极隔离开关（教学示意）",
    "summary": "刀臂绕可见转轴改变，断开的间隙用于理解隔离。不作为带负荷开断动作。",
    "parts": [
      {
        "id": "base",
        "name": "底架和支柱绝缘",
        "match": [
          "Knife base",
          "Pivot dielectric",
          "Pivot skirt",
          "Jaw dielectric",
          "Jaw skirt"
        ],
        "layer": "exterior",
        "meaning": "底架和支柱绝缘，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "contacts",
        "name": "固定触头和主端面",
        "match": [
          "Pivot bronze",
          "Jaw bronze",
          "Jaw fork",
          "Pivot terminal",
          "Jaw terminal"
        ],
        "layer": "exterior",
        "meaning": "固定触头和主端面，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "blade",
        "name": "刀臂与转轴",
        "match": [
          "Knife hinge",
          "Knife moving"
        ],
        "layer": "exterior",
        "meaning": "刀臂与转轴，仅原理教学，不代表规格或工程许可。"
      }
    ],
    "ports": [
      {
        "id": "pivot-terminal",
        "name": "隔离开关转轴侧端",
        "node": "Pivot terminal face",
        "faceNode": "Pivot terminal face",
        "position": [
          -0.675,
          0.73,
          0
        ],
        "domain": "PRIMARY_AC",
        "role": "terminal",
        "normal": [
          0,
          1,
          0
        ],
        "face": {
          "axis": "y",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "teachingVoltageClass": null,
        "pinout": null
      },
      {
        "id": "jaw-terminal",
        "name": "隔离开关静触头侧端",
        "node": "Jaw terminal face",
        "faceNode": "Jaw terminal face",
        "position": [
          0.675,
          0.73,
          0
        ],
        "domain": "PRIMARY_AC",
        "role": "terminal",
        "normal": [
          0,
          1,
          0
        ],
        "face": {
          "axis": "y",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "teachingVoltageClass": null,
        "pinout": null
      }
    ],
    "anchors": [],
    "knowledge": {
      "principle": "刀臂绕可见转轴改变，断开的间隙用于理解隔离。不作为带负荷开断动作。",
      "uses": [
        "集配电教学",
        "识别结构和分域"
      ],
      "cautions": [
        "开位间隙是模型几何，不是耐压距离；不代表已验电或可检修。",
        "无额定、针脚、极性、端序、绝缘、继保、开断与施工合格结论。"
      ],
      "sources": [
        "siemens-disconnector"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "overview",
          "title": "认识设备",
          "parts": [
            "base",
            "contacts",
            "blade"
          ],
          "note": "开位间隙是模型几何，不是耐压距离；不代表已验电或可检修。"
        }
      ]
    },
    "motion": {
      "exterior": [
        {
          "node": "Knife pivot axis",
          "kind": "rotation",
          "axisLocal": [
            0,
            0,
            1
          ],
          "closed": 0,
          "open": 54,
          "unit": "degrees"
        }
      ],
      "interior": []
    },
    "url": "assets/hv-switchgear/hv-disconnector.glb"
  },
  {
    "id": "hv-vacuum-breaker",
    "name": "单极真空断路器（教学示意）",
    "summary": "真空瓶内的固定与动触头沿轴分合，运动通过波纹管附近的连杆传递。这里不模拟拉弧、真空密封动作或故障电流。",
    "parts": [
      {
        "id": "body",
        "name": "底座和操动机构外观",
        "match": [
          "Breaker base",
          "Breaker actuator",
          "Breaker indicator",
          "Breaker bottom support",
          "Breaker lower support"
        ],
        "layer": "exterior",
        "meaning": "底座和操动机构外观，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "bottle",
        "name": "陶瓷真空瓶外壳",
        "match": [
          "Vacuum ceramic",
          "Vacuum upper",
          "Vacuum lower"
        ],
        "layer": "exterior",
        "meaning": "陶瓷真空瓶外壳，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "terminals",
        "name": "外部端面",
        "match": [
          "Breaker upper",
          "Breaker lower terminal"
        ],
        "layer": "exterior",
        "meaning": "外部端面，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "fixed",
        "name": "固定触头",
        "match": [
          "VCB fixed"
        ],
        "layer": "interior",
        "meaning": "固定触头，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "moving",
        "name": "动触头与操动联杆",
        "match": [
          "VCB moving",
          "VCB actuator"
        ],
        "layer": "interior",
        "meaning": "动触头与操动联杆，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "bellows",
        "name": "金属波纹管示意",
        "match": [
          "VCB bellows"
        ],
        "layer": "interior",
        "meaning": "金属波纹管示意，仅原理教学，不代表规格或工程许可。"
      }
    ],
    "ports": [
      {
        "id": "upper-terminal",
        "name": "断路器上端",
        "node": "Breaker upper terminal face",
        "faceNode": "Breaker upper terminal face",
        "position": [
          0,
          1.142,
          0
        ],
        "domain": "PRIMARY_AC",
        "role": "terminal",
        "normal": [
          0,
          1,
          0
        ],
        "face": {
          "axis": "y",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "teachingVoltageClass": null,
        "pinout": null
      },
      {
        "id": "lower-terminal",
        "name": "断路器下端",
        "node": "Breaker lower terminal face",
        "faceNode": "Breaker lower terminal face",
        "position": [
          0.314,
          0.466,
          0
        ],
        "domain": "PRIMARY_AC",
        "role": "terminal",
        "normal": [
          0,
          1,
          0
        ],
        "face": {
          "axis": "y",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "teachingVoltageClass": null,
        "pinout": null
      }
    ],
    "anchors": [],
    "knowledge": {
      "principle": "真空瓶内的固定与动触头沿轴分合，运动通过波纹管附近的连杆传递。这里不模拟拉弧、真空密封动作或故障电流。",
      "uses": [
        "集配电教学",
        "识别结构和分域"
      ],
      "cautions": [
        "触头开位仅为示意位移；断路器与保护控制配合，不表示本模型能识别故障。",
        "无额定、针脚、极性、端序、绝缘、继保、开断与施工合格结论。"
      ],
      "sources": [
        "eaton-vacuum"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "overview",
          "title": "认识设备",
          "parts": [
            "body",
            "bottle",
            "terminals",
            "fixed",
            "moving",
            "bellows"
          ],
          "note": "触头开位仅为示意位移；断路器与保护控制配合，不表示本模型能识别故障。"
        }
      ]
    },
    "motion": {
      "exterior": [],
      "interior": [
        {
          "node": "VCB moving assembly",
          "kind": "translation",
          "axisLocal": [
            0,
            -1,
            0
          ],
          "closed": 0,
          "open": 0.045,
          "unit": "metres"
        }
      ]
    },
    "shellMatch": [
      "Vacuum ceramic"
    ],
    "url": "assets/hv-switchgear/hv-vacuum-breaker.glb",
    "detailUrl": "assets/hv-switchgear/hv-vacuum-breaker-interior.glb"
  },
  {
    "id": "hv-current-transformer",
    "name": "电磁式电流互感器 CT（教学示意）",
    "summary": "示意主导体贯穿磁芯，二次环绕磁芯提供测量，不承担主功率。无端序、极性和准确级。",
    "parts": [
      {
        "id": "body",
        "name": "安装底座和环形绝缘外观",
        "match": [
          "CT mounting",
          "CT lower",
          "CT ring"
        ],
        "layer": "exterior",
        "meaning": "安装底座和环形绝缘外观，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "primary",
        "name": "一次贯穿导体",
        "match": [
          "CT primary"
        ],
        "layer": "exterior",
        "meaning": "一次贯穿导体，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "secondary",
        "name": "二次测量端面",
        "match": [
          "CT secondary"
        ],
        "layer": "exterior",
        "meaning": "二次测量端面，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "core",
        "name": "磁芯和内部支承",
        "match": [
          "CT magnetic",
          "CT internal"
        ],
        "layer": "interior",
        "meaning": "磁芯和内部支承，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "secondary-winding",
        "name": "二次绕组示意",
        "match": [
          "CT secondary"
        ],
        "layer": "interior",
        "meaning": "二次绕组示意，仅原理教学，不代表规格或工程许可。"
      }
    ],
    "ports": [
      {
        "id": "primary-left",
        "name": "一次侧左端（非极性）",
        "node": "CT primary left terminal face",
        "faceNode": "CT primary left terminal face",
        "position": [
          -0.46,
          0.7745,
          0
        ],
        "domain": "PRIMARY_AC",
        "role": "terminal",
        "normal": [
          0,
          1,
          0
        ],
        "face": {
          "axis": "y",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "teachingVoltageClass": null,
        "pinout": null
      },
      {
        "id": "primary-right",
        "name": "一次侧右端（非极性）",
        "node": "CT primary right terminal face",
        "faceNode": "CT primary right terminal face",
        "position": [
          0.46,
          0.7745,
          0
        ],
        "domain": "PRIMARY_AC",
        "role": "terminal",
        "normal": [
          0,
          1,
          0
        ],
        "face": {
          "axis": "y",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "teachingVoltageClass": null,
        "pinout": null
      },
      {
        "id": "measurement-left",
        "name": "二次测量左端（端序未定）",
        "node": "CT secondary left terminal face",
        "faceNode": "CT secondary left terminal face",
        "position": [
          -0.047,
          0.306,
          0.268
        ],
        "domain": "CT_SECONDARY",
        "role": "measurement-terminal",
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
        "teachingVoltageClass": null,
        "pinout": null
      },
      {
        "id": "measurement-right",
        "name": "二次测量右端（端序未定）",
        "node": "CT secondary right terminal face",
        "faceNode": "CT secondary right terminal face",
        "position": [
          0.047,
          0.306,
          0.268
        ],
        "domain": "CT_SECONDARY",
        "role": "measurement-terminal",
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
        "teachingVoltageClass": null,
        "pinout": null
      }
    ],
    "anchors": [],
    "knowledge": {
      "principle": "示意主导体贯穿磁芯，二次环绕磁芯提供测量，不承担主功率。无端序、极性和准确级。",
      "uses": [
        "集配电教学",
        "识别结构和分域"
      ],
      "cautions": [
        "CT二次禁止作为正常开路运行教学，未画可操作二次回路。",
        "无额定、针脚、极性、端序、绝缘、继保、开断与施工合格结论。"
      ],
      "sources": [
        "hitachi-ct",
        "schneider-measurement"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "overview",
          "title": "认识设备",
          "parts": [
            "body",
            "primary",
            "secondary",
            "core",
            "secondary-winding"
          ],
          "note": "CT二次禁止作为正常开路运行教学，未画可操作二次回路。"
        }
      ]
    },
    "shellMatch": [
      "CT ring"
    ],
    "url": "assets/hv-switchgear/hv-current-transformer.glb",
    "detailUrl": "assets/hv-switchgear/hv-current-transformer-interior.glb"
  },
  {
    "id": "hv-voltage-transformer",
    "name": "电磁式电压互感器 VT（教学示意）",
    "summary": "VT的一次作为并联电压取样，不串接主功率。双绕组及磁芯为原理示意，不是供电变压器。",
    "parts": [
      {
        "id": "body",
        "name": "安装底座和绝缘外箱",
        "match": [
          "VT mounting",
          "VT insulation tank"
        ],
        "layer": "exterior",
        "meaning": "安装底座和绝缘外箱，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "primary",
        "name": "一次并联取样端",
        "match": [
          "VT bushing",
          "VT primary"
        ],
        "layer": "exterior",
        "meaning": "一次并联取样端，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "secondary",
        "name": "二次测量端面",
        "match": [
          "VT secondary"
        ],
        "layer": "exterior",
        "meaning": "二次测量端面，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "core",
        "name": "铁芯和支承",
        "match": [
          "VT core",
          "VT internal",
          "VT winding lower"
        ],
        "layer": "interior",
        "meaning": "铁芯和支承，仅原理教学，不代表规格或工程许可。"
      },
      {
        "id": "windings",
        "name": "电气隔离的示意绕组",
        "match": [
          "VT primary winding",
          "VT secondary winding",
          "VT winding insulation"
        ],
        "layer": "interior",
        "meaning": "电气隔离的示意绕组，仅原理教学，不代表规格或工程许可。"
      }
    ],
    "ports": [
      {
        "id": "primary-tap-left",
        "name": "一次测量支路左端",
        "node": "VT primary left terminal face",
        "faceNode": "VT primary left terminal face",
        "position": [
          -0.22,
          1.066,
          0
        ],
        "domain": "PRIMARY_AC",
        "role": "primary-tap",
        "normal": [
          0,
          1,
          0
        ],
        "face": {
          "axis": "y",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "teachingVoltageClass": null,
        "pinout": null,
        "measurementTapOnly": true,
        "pairFamily": "YHC_VT_PRIMARY_BRANCH_TEACHING_V1"
      },
      {
        "id": "primary-tap-right",
        "name": "一次测量支路右端",
        "node": "VT primary right terminal face",
        "faceNode": "VT primary right terminal face",
        "position": [
          0.22,
          1.066,
          0
        ],
        "domain": "PRIMARY_AC",
        "role": "primary-tap",
        "normal": [
          0,
          1,
          0
        ],
        "face": {
          "axis": "y",
          "side": "max"
        },
        "conceptOnly": true,
        "rating": null,
        "teachingVoltageClass": null,
        "pinout": null,
        "measurementTapOnly": true,
        "pairFamily": "YHC_VT_PRIMARY_BRANCH_TEACHING_V1"
      },
      {
        "id": "measurement-left",
        "name": "二次测量左端（端序未定）",
        "node": "VT secondary left terminal face",
        "faceNode": "VT secondary left terminal face",
        "position": [
          -0.042,
          0.305,
          0.32
        ],
        "domain": "VT_SECONDARY",
        "role": "measurement-terminal",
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
        "teachingVoltageClass": null,
        "pinout": null
      },
      {
        "id": "measurement-right",
        "name": "二次测量右端（端序未定）",
        "node": "VT secondary right terminal face",
        "faceNode": "VT secondary right terminal face",
        "position": [
          0.042,
          0.305,
          0.32
        ],
        "domain": "VT_SECONDARY",
        "role": "measurement-terminal",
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
        "teachingVoltageClass": null,
        "pinout": null
      }
    ],
    "anchors": [],
    "knowledge": {
      "principle": "VT的一次作为并联电压取样，不串接主功率。双绕组及磁芯为原理示意，不是供电变压器。",
      "uses": [
        "集配电教学",
        "识别结构和分域"
      ],
      "cautions": [
        "VT二次不作为短路运行教学，未画可操作二次回路。",
        "无额定、针脚、极性、端序、绝缘、继保、开断与施工合格结论。"
      ],
      "sources": [
        "hitachi-vt",
        "schneider-measurement"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "overview",
          "title": "认识设备",
          "parts": [
            "body",
            "primary",
            "secondary",
            "core",
            "windings"
          ],
          "note": "VT二次不作为短路运行教学，未画可操作二次回路。"
        }
      ]
    },
    "shellMatch": [
      "VT insulation tank"
    ],
    "url": "assets/hv-switchgear/hv-voltage-transformer.glb",
    "detailUrl": "assets/hv-switchgear/hv-voltage-transformer-interior.glb"
  }
];
export const hvSources=[
  {
    "id": "core",
    "url": "https://www.hitachienergy.com/us/en/products-and-solutions/transformers/power-transformers/generator-step-up-transformers-gsu/core-type-transformers"
  },
  {
    "id": "non-auto",
    "url": "https://www.hitachienergy.com/me/en/products-and-solutions/transformers/power-transformers/system-intertie-transformers/non-autotransformers"
  },
  {
    "id": "bushing",
    "url": "https://www.hitachienergy.com/us/en/products-and-solutions/insulation-and-components/transformer-insulation-components/transformer-bushings/bushings-product-selection/ac-bushings-padmounted-lv-bushings"
  },
  {
    "id": "post",
    "url": "https://www.hitachienergy.com/in/en/products-and-solutions/insulation-and-components/transformer-insulation-components/composite-insulators/composite-station-post-insulators-245-800kv"
  },
  {
    "id": "siemens-disconnector",
    "title": "Siemens Energy: Disconnectors and Earthing Switches",
    "url": "https://www.siemens-energy.com/global/en/home/products-services/product-offerings/disconnectors-earthing-switches.html",
    "scope": "只支持隔离开关可见隔离间隙概念。"
  },
  {
    "id": "eaton-vacuum",
    "title": "Eaton: Fundamentals of vacuum interrupter technology",
    "url": "https://www.eaton.com/us/en-us/products/electrical-circuit-protection/vacuum-interrupters/vacuum-interrupters---fundamentals-of-vacuum-interrupter-technol.html",
    "scope": "支持真空陶瓷包壳、动静触头及波纹管的一般原理。"
  },
  {
    "id": "hitachi-ct",
    "title": "Hitachi Energy: Current transformers and sensors",
    "url": "https://www.hitachienergy.com/products-and-solutions/instrument-transformers/current-transformers-and-sensors",
    "scope": "支持测量与保护输入用途。"
  },
  {
    "id": "hitachi-vt",
    "title": "Hitachi Energy: Voltage transformers",
    "url": "https://www.hitachienergy.com/us/en/products-and-solutions/instrument-transformers/voltage-transformers",
    "scope": "支持电磁式仪用电压互感器类别。"
  },
  {
    "id": "schneider-measurement",
    "title": "Schneider Electric: PM2200 Safety Precautions",
    "url": "https://productinfo.se.com/pm2200/5afc2b5546e0fb00011e5e9d/PM2200%20series%20User%20Manual/English/Safety_CommonHazardStatementElements_0000034447.xml",
    "scope": "支持CT二次不可开路与VT二次不可短路边界。"
  }
];
