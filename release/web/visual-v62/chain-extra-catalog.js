export const extraChainCatalog=[
  {
    "id": "quartz-feedstock",
    "name": "石英原料外观",
    "url": "assets/chain-extra/quartz-feedstock.glb",
    "parts": [
      {
        "id": "mineral",
        "name": "石英块",
        "match": [
          "Quartz fragment"
        ],
        "meaning": "石英块的教学外观，不是厂家内部或工程设计。"
      }
    ],
    "interfaces": [
      {
        "id": "quartz-feedstock-stage",
        "name": "上游原料",
        "role": "process",
        "partId": "mineral",
        "description": "工艺语义关联，不是物理或电气接口。"
      }
    ],
    "knowledge": {
      "principle": "石英是硅原料链的上游来源之一；此处只展示粗粒原料形态。",
      "uses": [
        "产业链知识讲解",
        "代码视频候选素材"
      ],
      "cautions": [
        "未表示矿床、开采、选矿、冶炼或提纯。",
        "颜色形状不能判定成分、纯度或可用于光伏级硅。"
      ],
      "sources": [
        "doe-manufacturing"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "quartz-feedstock-whole",
          "title": "石英原料外观",
          "parts": [],
          "note": "整体外观说明"
        },
        {
          "id": "quartz-feedstock-mineral",
          "title": "石英块",
          "parts": [
            "mineral"
          ],
          "note": "石英块的教学外观，不是厂家内部或工程设计。"
        }
      ]
    },
    "summary": "石英是硅原料链的上游来源之一；此处只展示粗粒原料形态。",
    "preview": "assets/chain-extra/previews/quartz-feedstock.png"
  },
  {
    "id": "wafer-wet-bench",
    "name": "硅片湿法处理台教学外观",
    "url": "assets/chain-extra/wafer-wet-bench.glb",
    "parts": [
      {
        "id": "body",
        "name": "机体与支脚",
        "match": [
          "Wet bench cabinet",
          "Levelling foot"
        ],
        "meaning": "机体与支脚的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "baths",
        "name": "槽体与盖板",
        "match": [
          "Bath bottom",
          "Bath sidewall",
          "Bath endwall",
          "Closed bath lid",
          "Lid handle"
        ],
        "meaning": "槽体与盖板的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "basket",
        "name": "片篮",
        "match": [
          "Wafer basket"
        ],
        "meaning": "片篮的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "wafer",
        "name": "示意硅片",
        "match": [
          "Illustrative wafer"
        ],
        "meaning": "示意硅片的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "exhaust",
        "name": "排风外观",
        "match": [
          "Rear exhaust plenum",
          "Exhaust slot"
        ],
        "meaning": "排风外观的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "controls",
        "name": "控制面板",
        "match": [
          "Control console",
          "Status display"
        ],
        "meaning": "控制面板的教学外观，不是厂家内部或工程设计。"
      }
    ],
    "interfaces": [
      {
        "id": "wafer-wet-bench-stage",
        "name": "部分电池制程",
        "role": "process",
        "partId": "body",
        "description": "工艺语义关联，不是物理或电气接口。"
      }
    ],
    "knowledge": {
      "principle": "电池制造包含硅片表面处理等步骤；本台仅为湿法槽体、片篮与外观排风的教学组合。",
      "uses": [
        "产业链知识讲解",
        "代码视频候选素材"
      ],
      "cautions": [
        "不指定制绒、清洗的实际槽序、化学品、浓度、温度、时间或操作规程。",
        "不是完整电池生产线；扩散、沉积、钝化、金属化等设备仍缺失。",
        "槽无液体，排风仅外观，未证明安全和耐腐蚀。"
      ],
      "sources": [
        "doe-manufacturing"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "wafer-wet-bench-whole",
          "title": "硅片湿法处理台教学外观",
          "parts": [],
          "note": "整体外观说明"
        },
        {
          "id": "wafer-wet-bench-body",
          "title": "机体与支脚",
          "parts": [
            "body"
          ],
          "note": "机体与支脚的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "wafer-wet-bench-baths",
          "title": "槽体与盖板",
          "parts": [
            "baths"
          ],
          "note": "槽体与盖板的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "wafer-wet-bench-basket",
          "title": "片篮",
          "parts": [
            "basket"
          ],
          "note": "片篮的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "wafer-wet-bench-wafer",
          "title": "示意硅片",
          "parts": [
            "wafer"
          ],
          "note": "示意硅片的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "wafer-wet-bench-exhaust",
          "title": "排风外观",
          "parts": [
            "exhaust"
          ],
          "note": "排风外观的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "wafer-wet-bench-controls",
          "title": "控制面板",
          "parts": [
            "controls"
          ],
          "note": "控制面板的教学外观，不是厂家内部或工程设计。"
        }
      ]
    },
    "summary": "电池制造包含硅片表面处理等步骤；本台仅为湿法槽体、片篮与外观排风的教学组合。",
    "preview": "assets/chain-extra/previews/wafer-wet-bench.png"
  },
  {
    "id": "module-finishing-station",
    "name": "组件装框与接线盒工位",
    "url": "assets/chain-extra/module-finishing-station.glb",
    "parts": [
      {
        "id": "bench",
        "name": "工作台与支腿",
        "match": [
          "Worktable top",
          "Worktable leg"
        ],
        "meaning": "工作台与支腿的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "laminate",
        "name": "背面朝上层压件",
        "match": [
          "Rear-facing laminate"
        ],
        "meaning": "背面朝上层压件的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "frame",
        "name": "铝边框",
        "match": [
          "Aluminium long frame",
          "Aluminium short frame"
        ],
        "meaning": "铝边框的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "junction",
        "name": "接线盒外壳与盖",
        "match": [
          "Junction box housing",
          "Junction box lid"
        ],
        "meaning": "接线盒外壳与盖的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "positive",
        "name": "正极短引线与接头（教学约定）",
        "match": [
          "Positive lead",
          "Positive connector"
        ],
        "meaning": "正极短引线与接头（教学约定）的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "negative",
        "name": "负极短引线与接头（教学约定）",
        "match": [
          "Negative lead",
          "Negative connector"
        ],
        "meaning": "负极短引线与接头（教学约定）的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "locating",
        "name": "侧向与端部定位工具",
        "match": [
          "Side locating jaw",
          "Side actuator",
          "End locating jaw"
        ],
        "meaning": "侧向与端部定位工具的教学外观，不是厂家内部或工程设计。"
      },
      {
        "id": "tools",
        "name": "工具与控制",
        "match": [
          "Tool tray",
          "Sealant applicator",
          "Workbench control"
        ],
        "meaning": "工具与控制的教学外观，不是厂家内部或工程设计。"
      }
    ],
    "interfaces": [
      {
        "id": "module-finishing-station-stage",
        "name": "后续装配",
        "role": "process",
        "partId": "bench",
        "description": "工艺语义关联，不是物理或电气接口。"
      }
    ],
    "knowledge": {
      "principle": "层压之后可进行装框和接线盒装配；当前仅展示静态成品与工具的位置关系。",
      "uses": [
        "产业链知识讲解",
        "代码视频候选素材"
      ],
      "cautions": [
        "未显示真实胶层、固化、接线盒内部、二极管和焊接；短引线正负为教学约定，不代表厂家端口定义。",
        "工具接触定位不代表已经实现夹持力、机构动作或可执行生产工艺。",
        "为讲解汇集两个工序，不宣称厂家实际采用该工位布局。"
      ],
      "sources": [
        "doe-manufacturing"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "module-finishing-station-whole",
          "title": "组件装框与接线盒工位",
          "parts": [],
          "note": "整体外观说明"
        },
        {
          "id": "module-finishing-station-bench",
          "title": "工作台与支腿",
          "parts": [
            "bench"
          ],
          "note": "工作台与支腿的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "module-finishing-station-laminate",
          "title": "背面朝上层压件",
          "parts": [
            "laminate"
          ],
          "note": "背面朝上层压件的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "module-finishing-station-frame",
          "title": "铝边框",
          "parts": [
            "frame"
          ],
          "note": "铝边框的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "module-finishing-station-junction",
          "title": "接线盒外壳与盖",
          "parts": [
            "junction"
          ],
          "note": "接线盒外壳与盖的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "module-finishing-station-positive",
          "title": "正极短引线与接头（教学约定）",
          "parts": [
            "positive"
          ],
          "note": "正极短引线与接头（教学约定）的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "module-finishing-station-negative",
          "title": "负极短引线与接头（教学约定）",
          "parts": [
            "negative"
          ],
          "note": "负极短引线与接头（教学约定）的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "module-finishing-station-locating",
          "title": "侧向与端部定位工具",
          "parts": [
            "locating"
          ],
          "note": "侧向与端部定位工具的教学外观，不是厂家内部或工程设计。"
        },
        {
          "id": "module-finishing-station-tools",
          "title": "工具与控制",
          "parts": [
            "tools"
          ],
          "note": "工具与控制的教学外观，不是厂家内部或工程设计。"
        }
      ]
    },
    "summary": "层压之后可进行装框和接线盒装配；当前仅展示静态成品与工具的位置关系。",
    "preview": "assets/chain-extra/previews/module-finishing-station.png"
  }
];
