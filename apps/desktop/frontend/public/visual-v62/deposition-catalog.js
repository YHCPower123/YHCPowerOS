export const depositionCatalog=[
  {
    "id": "siemens-deposition",
    "name": "Siemens多晶硅沉积反应器教学模型",
    "url": "assets/chain-deposition/siemens-deposition.glb",
    "summary": "沉积阶段的钟罩、底板、支承和U形硅芯，不是整套提纯生产线。",
    "parts": [
      {
        "id": "base",
        "name": "反应器底板",
        "match": [
          "Reactor base plate"
        ],
        "meaning": "承托几何，不是压力容器设计。"
      },
      {
        "id": "flange",
        "name": "炉罩座圈",
        "match": [
          "Bell seating flange"
        ],
        "meaning": "示意炉罩与底板关系，未画密封或紧固件。"
      },
      {
        "id": "front",
        "name": "炉罩前半（教学拆分）",
        "match": [
          "Bell front"
        ],
        "meaning": "前后分组仅供剖示，不代表真实炉罩沿此处可拆。"
      },
      {
        "id": "rear",
        "name": "炉罩后半（教学拆分）",
        "match": [
          "Bell rear"
        ],
        "meaning": "金属钟罩外形，不含夹套或冷却管道。"
      },
      {
        "id": "supports",
        "name": "简化底部电极支承",
        "match": [
          "Simplified electrode support"
        ],
        "meaning": "只表达底部支承与供电位置的一般概念，非可连接电气端子。"
      },
      {
        "id": "seed",
        "name": "U形硅芯",
        "match": [
          "U silicon seed"
        ],
        "meaning": "同一棒的中心硅芯；数量与尺寸仅教学。"
      },
      {
        "id": "deposit",
        "name": "沉积硅外层",
        "match": [
          "Deposited silicon layer"
        ],
        "meaning": "围绕硅芯的沉积体示意，与硅芯是同一棒的层次，不是两套独立棒。"
      }
    ],
    "interfaces": [
      {
        "id": "deposition-stage",
        "name": "多晶硅沉积阶段",
        "role": "process",
        "partId": "deposit",
        "description": "工序语义；没有虚构气口、电源端子或管路连接。"
      }
    ],
    "knowledge": {
      "principle": "Siemens工艺中硅在硅芯表面沉积，逐渐形成U形多晶硅棒。此模型仅表达该层次关系。",
      "uses": [
        "产业链沉积阶段识别",
        "外壳隐藏与内部层次讲解",
        "视频镜头候选"
      ],
      "cautions": [
        "不是拉晶炉，未展示熔体、籽晶提拉或单晶生长。",
        "上游原料转化、提纯、循环与尾气系统未建模，不能把沉积反应器称为提纯全流程。",
        "不提供温度、压力、流量、配比、电参数、阀门或操作步骤。",
        "几何尺寸、3组棒数量和着色是教学选择，非厂家复刻或工业规格。",
        "内芯与沉积外层为同一根棒的连续层次，外层为中空包覆几何；隐藏外层查看硅芯不表示两套独立物体同时生产。",
        "外壳前后拆分是教学切视，不是真实设备拆卸方法；未验压力密封、冷却、机械强度或化学安全。"
      ],
      "sources": [
        "doe-manufacturing",
        "wacker-patent-background"
      ]
    },
    "video": {
      "shots": [
        {
          "id": "closed",
          "title": "外壳与底板",
          "parts": [
            "base",
            "flange",
            "front",
            "rear"
          ],
          "note": "外观状态"
        },
        {
          "id": "cutaway",
          "title": "隐藏前罩显示硅棒",
          "parts": [
            "base",
            "flange",
            "rear",
            "supports",
            "deposit"
          ],
          "note": "教学隐藏，不是运行开罩"
        },
        {
          "id": "seed",
          "title": "隐藏沉积层看U形硅芯",
          "parts": [
            "base",
            "supports",
            "seed"
          ],
          "note": "同一棒的内部结构示意，不展示危险操作"
        }
      ]
    },
    "verification": {
      "engineering": false,
      "manufacturer": false,
      "processRecipe": false,
      "productionIntegration": false
    },
    "preview": "assets/chain-deposition/exterior.png"
  }
];
export const depositionSources=[
  {
    "id": "doe-manufacturing",
    "title": "DOE Solar Photovoltaic Manufacturing Basics",
    "url": "https://www.energy.gov/cmei/systems/solar-photovoltaic-manufacturing-basics",
    "checkedAt": "2026-11-18",
    "supports": "Siemens工艺及U形硅棒沉积的一般原理。"
  },
  {
    "id": "wacker-patent-background",
    "title": "Wacker 原始专利公开 WO2016026728A1（背景说明）",
    "url": "https://patents.google.com/patent/WO2016026728A1/en",
    "checkedAt": "2026-11-18",
    "supports": "金属底板、钟罩、底部电极支承的一般结构；未采用具体权利要求/操作实施例，不作专利许可或法律结论。"
  }
];
