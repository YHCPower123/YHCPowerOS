window.ENERGY_GRAPHS={
  "version": "energy-diagrams-v1",
  "symbolStatus": "原创简化教学符号，未逐项核验GB/T4728/IEC60617，不是施工图",
  "sources": {
    "storage-catalog.js:ema-ess": {
      "id": "ema-ess",
      "title": "EMA Handbook for Energy Storage Systems (2020)",
      "url": "https://www.ema.gov.sg/content/dam/corporate/resources/educational-materials/handbook/handbook-pdfs/english/EMA-Resources-Educational-Materials-Handbook-Energy-Storage-Systems-20201022.pdf",
      "scope": "电池系统、BMS、PCS、EMS职责；本模型不复用其中数值或施工规范。"
    },
    "storage-catalog.js:catl-hierarchy": {
      "id": "catl-hierarchy",
      "title": "CATL BESS Product Brochure (2020)",
      "url": "https://www.catl.com/en/uploads/1/file/public/202107/20210708175207_fl5p1gp1gs.pdf",
      "scope": "电芯/模组/簇和采样管理层级一般区别；非该厂家设备复刻或额定规格。"
    },
    "storage-catalog.js:ema-ess-handbook": {
      "id": "ema-ess-handbook",
      "title": "EMA Handbook for Energy Storage Systems",
      "url": "https://www.ema.gov.sg/content/dam/corporate/resources/educational-materials/handbook/handbook-pdfs/english/EMA-Resources-Educational-Materials-Handbook-Energy-Storage-Systems-20201022.pdf",
      "scope": "一般BTMS和探测概念，不支持本模型布局或尺寸。"
    },
    "storage-catalog.js:EMA-ESS-2020": {
      "id": "EMA-ESS-2020",
      "title": "EMA Handbook for Energy Storage Systems",
      "url": "https://www.ema.gov.sg/content/dam/corporate/resources/educational-materials/handbook/handbook-pdfs/english/EMA-Resources-Educational-Materials-Handbook-Energy-Storage-Systems-20201022.pdf",
      "scope": "一般BESS子系统职责；不作为本模型接线与机械尺寸依据"
    },
    "storage-catalog.js:Delta-ESS": {
      "id": "Delta-ESS",
      "title": "Delta Energy Storage Systems",
      "url": "https://www.delta-singapore.com/en-SG/products/Energy-Storage-Systems/ALL/",
      "scope": "双向功率调节及站点控制的一般系统说明；未复制厂家几何、电路或额定值"
    },
    "charging-catalog.js:doe-afdc-vehicle": {
      "id": "doe-afdc-vehicle",
      "title": "DOE AFDC How Do All-Electric Cars Work?",
      "url": "https://afdc.energy.gov/vehicles/how-do-all-electric-cars-work.html",
      "checkedAt": "2026-11-18",
      "scope": "OBC将充电口交流转换为直流。"
    },
    "charging-catalog.js:doe-nrel-handbook": {
      "id": "doe-nrel-handbook",
      "title": "DOE/NREL Plug-In Electric Vehicle Handbook",
      "url": "https://afdc.energy.gov/files/u/publication/51228.pdf",
      "checkedAt": "2026-11-18",
      "scope": "AC EVSE与车载转换一般分工，不据此复制海外针脚或标准。"
    },
    "charging-catalog.js:afdc-bev": {
      "id": "afdc-bev",
      "title": "DOE Alternative Fuels Data Center: How Do All-Electric Cars Work?",
      "url": "https://afdc.energy.gov/vehicles/how-do-all-electric-cars-work.html",
      "scope": "支持充电口、OBC、动力电池包的一般职责，不支持模型布置或规格。"
    },
    "charging-catalog.js:afdc-dc-route": {
      "id": "afdc-dc-route",
      "title": "Florida Department of Transportation: Florida Electric Vehicle Roadmap, hosted by DOE AFDC",
      "url": "https://afdc.energy.gov/files/u/publication/EV_ROADMAP_REPORT_2020.pdf",
      "scope": "仅支持DC快速充电一般能量路径，不用于端口形状或额定参数。"
    },
    "wind-catalog.js:ABB-medium-speed": {
      "id": "ABB-medium-speed",
      "url": "https://new.abb.com/windpower/wind-power-generation/medium-speed-full-converter-electrical-drivetrain-package"
    },
    "wind-catalog.js:ABB-ACS880-D": {
      "id": "ABB-ACS880-D",
      "url": "https://library.e.abb.com/public/234b1c2e9fa84f93a87be7b2be2b7996/EN_ACS880-77CC_77LC_87CC_87LC_SD_D_A4.pdf",
      "pages": "13–14"
    },
    "wind-catalog.js:DOE-components": {
      "id": "DOE-components",
      "url": "https://www.energy.gov/cmei/systems/explore-wind-turbine-text-version"
    },
    "wind-catalog.js:abb-wind-medium": {
      "id": "abb-wind-medium",
      "title": "ABB Medium-speed full converter electrical drivetrain package",
      "url": "https://new.abb.com/windpower/wind-power-generation/medium-speed-full-converter-electrical-drivetrain-package",
      "scope": "支持所选架构存在，不支持模型尺寸。"
    },
    "wind-catalog.js:abb-wind-system": {
      "id": "abb-wind-system",
      "title": "ABB Wind turbine converters System description",
      "url": "https://library.e.abb.com/public/234b1c2e9fa84f93a87be7b2be2b7996/EN_ACS880-77CC_77LC_87CC_87LC_SD_D_A4.pdf",
      "scope": "一般机侧/网侧功能链，未复制厂商机械或具体线路。"
    },
    "hv-catalog.js:core": {
      "id": "core",
      "url": "https://www.hitachienergy.com/us/en/products-and-solutions/transformers/power-transformers/generator-step-up-transformers-gsu/core-type-transformers"
    },
    "hv-catalog.js:non-auto": {
      "id": "non-auto",
      "url": "https://www.hitachienergy.com/me/en/products-and-solutions/transformers/power-transformers/system-intertie-transformers/non-autotransformers"
    },
    "hv-catalog.js:bushing": {
      "id": "bushing",
      "url": "https://www.hitachienergy.com/us/en/products-and-solutions/insulation-and-components/transformer-insulation-components/transformer-bushings/bushings-product-selection/ac-bushings-padmounted-lv-bushings"
    },
    "hv-catalog.js:post": {
      "id": "post",
      "url": "https://www.hitachienergy.com/in/en/products-and-solutions/insulation-and-components/transformer-insulation-components/composite-insulators/composite-station-post-insulators-245-800kv"
    },
    "hv-catalog.js:siemens-disconnector": {
      "id": "siemens-disconnector",
      "title": "Siemens Energy: Disconnectors and Earthing Switches",
      "url": "https://www.siemens-energy.com/global/en/home/products-services/product-offerings/disconnectors-earthing-switches.html",
      "scope": "只支持隔离开关可见隔离间隙概念。"
    },
    "hv-catalog.js:eaton-vacuum": {
      "id": "eaton-vacuum",
      "title": "Eaton: Fundamentals of vacuum interrupter technology",
      "url": "https://www.eaton.com/us/en-us/products/electrical-circuit-protection/vacuum-interrupters/vacuum-interrupters---fundamentals-of-vacuum-interrupter-technol.html",
      "scope": "支持真空陶瓷包壳、动静触头及波纹管的一般原理。"
    },
    "hv-catalog.js:hitachi-ct": {
      "id": "hitachi-ct",
      "title": "Hitachi Energy: Current transformers and sensors",
      "url": "https://www.hitachienergy.com/products-and-solutions/instrument-transformers/current-transformers-and-sensors",
      "scope": "支持测量与保护输入用途。"
    },
    "hv-catalog.js:hitachi-vt": {
      "id": "hitachi-vt",
      "title": "Hitachi Energy: Voltage transformers",
      "url": "https://www.hitachienergy.com/us/en/products-and-solutions/instrument-transformers/voltage-transformers",
      "scope": "支持电磁式仪用电压互感器类别。"
    },
    "hv-catalog.js:schneider-measurement": {
      "id": "schneider-measurement",
      "title": "Schneider Electric: PM2200 Safety Precautions",
      "url": "https://productinfo.se.com/pm2200/5afc2b5546e0fb00011e5e9d/PM2200%20series%20User%20Manual/English/Safety_CommonHazardStatementElements_0000034447.xml",
      "scope": "支持CT二次不可开路与VT二次不可短路边界。"
    }
  },
  "assets": {
    "storage-cell": {
      "id": "storage-cell",
      "name": "方形电芯",
      "url": "assets/storage-cells/cell-exterior.glb",
      "page": "storage.html",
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
      "source": "storage-catalog.js"
    },
    "storage-module": {
      "id": "storage-module",
      "name": "电池模组",
      "url": "assets/storage-cells/module-exterior.glb",
      "page": "storage.html",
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
      "source": "storage-catalog.js"
    },
    "storage-rack": {
      "id": "storage-rack",
      "name": "电池簇架",
      "url": "assets/storage-cells/rack-exterior.glb",
      "page": "storage.html",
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
      "source": "storage-catalog.js"
    },
    "storage-cabinet": {
      "id": "storage-cabinet",
      "name": "风冷储能电池柜（教学示意）",
      "url": "assets/storage-cabinet/cabinet.glb",
      "page": "storage.html",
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
      "source": "storage-catalog.js"
    },
    "storage-pcs": {
      "id": "storage-pcs",
      "name": "双向储能PCS",
      "url": "assets/storage-pcs/pcs-exterior.glb",
      "page": "storage.html",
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
      "source": "storage-catalog.js"
    },
    "storage-ems": {
      "id": "storage-ems",
      "name": "EMS能量管理控制箱",
      "url": "assets/storage-pcs/ems-controller.glb",
      "page": "storage.html",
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
      "source": "storage-catalog.js"
    },
    "storage-bms": {
      "id": "storage-bms",
      "name": "BMS采样控制件",
      "url": "assets/storage-pcs/bms-controller.glb",
      "page": "storage.html",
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
      "source": "storage-catalog.js"
    },
    "ac-wallbox-exterior": {
      "id": "ac-wallbox-exterior",
      "name": "交流壁挂供电设备",
      "url": "assets/charging-evse/ac-wallbox-exterior.glb",
      "page": "charging.html",
      "knowledge": {
        "principle": "本设备向车辆提供交流电并执行开关/控制功能；AC转DC在车载OBC，不在本壁挂桩。",
        "uses": [
          "交流充电链讲解",
          "单设备内部识别",
          "代码视频候选"
        ],
        "cautions": [
          "未知额定功率、电压、电流、相数、标准型号或通信协议。",
          "内部没有整流器或变压器，未画真实控制/保护电路。",
          "保护接地/控制信号此批不展开针脚，不能作为施工接线图。",
          "墙面是可隐藏教学参考面，不代表建筑承载与紧固件已核验。",
          "枪座DOCK仅机械停放，不允许导电能流；尾线与车辆接合面为不同端口。",
          "未知额定功率、电压、电流、相数、标准型号或通信协议。",
          "内部没有整流器或变压器，未画真实控制/保护电路。",
          "保护接地/控制信号此批不展开针脚，不能作为施工接线图。",
          "墙面是可隐藏教学参考面，不代表建筑承载与紧固件已核验。",
          "枪座DOCK仅机械停放，不允许导电能流；尾线与车辆接合面为不同端口。"
        ],
        "sources": [
          "doe-afdc-vehicle",
          "doe-nrel-handbook"
        ]
      },
      "ports": [
        {
          "id": "supply",
          "name": "交流供电入口",
          "node": "AC_supply_entry",
          "faceNode": "AC_supply_entry",
          "domain": "AC_SUPPLY",
          "role": "inlet",
          "pairFamily": "YHC_AC_SUPPLY_TEACHING_V1",
          "face": {
            "axis": "y",
            "side": "min"
          },
          "expectedWorldPosition": [
            -0.07000000029802322,
            0,
            0
          ],
          "expectedWorldNormal": [
            0,
            -1,
            0
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        },
        {
          "id": "tether",
          "name": "交流枪线出口",
          "node": "AC_cable_outlet",
          "faceNode": "AC_cable_outlet",
          "domain": "EV_AC",
          "role": "cable-origin",
          "pairFamily": "YHC_AC_TETHER_TEACHING_V1",
          "face": {
            "axis": "y",
            "side": "min"
          },
          "expectedWorldPosition": [
            0.07000000029802322,
            0,
            0
          ],
          "expectedWorldNormal": [
            0,
            -1,
            0
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        },
        {
          "id": "dock",
          "name": "机械停放枪座",
          "node": "Gun_dock_holder",
          "faceNode": "Gun_dock_holder",
          "domain": "DOCK",
          "role": "dock-seat",
          "pairFamily": "YHC_AC_DOCK_TEACHING_V1",
          "face": {
            "axis": "z",
            "side": "max"
          },
          "expectedWorldPosition": [
            0.2199999988079071,
            0.25,
            0.07999999821186066
          ],
          "expectedWorldNormal": [
            0,
            0,
            1
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        }
      ],
      "source": "charging-catalog.js"
    },
    "ac-charge-handle": {
      "id": "ac-charge-handle",
      "name": "交流充电枪教学外观",
      "url": "assets/charging-evse/ac-charge-handle.glb",
      "page": "charging.html",
      "knowledge": {
        "principle": "通用枪柄和封闭接合面，只表达插接和尾缆连接；未绘任何标准针脚。",
        "uses": [
          "交流充电链讲解",
          "单设备内部识别",
          "代码视频候选"
        ],
        "cautions": [
          "未知额定功率、电压、电流、相数、标准型号或通信协议。",
          "内部没有整流器或变压器，未画真实控制/保护电路。",
          "保护接地/控制信号此批不展开针脚，不能作为施工接线图。",
          "墙面是可隐藏教学参考面，不代表建筑承载与紧固件已核验。",
          "枪座DOCK仅机械停放，不允许导电能流；尾线与车辆接合面为不同端口。"
        ],
        "sources": [
          "doe-afdc-vehicle",
          "doe-nrel-handbook"
        ]
      },
      "ports": [
        {
          "id": "vehicle",
          "name": "交流车辆接合面",
          "node": "AC_gun_mating_face",
          "faceNode": "AC_gun_mating_face",
          "domain": "EV_AC",
          "role": "plug",
          "pairFamily": "YHC_EV_AC_TEACHING_V1",
          "face": {
            "axis": "y",
            "side": "max"
          },
          "expectedWorldPosition": [
            0,
            -5.374354514670155e-10,
            0.11999999738956516
          ],
          "expectedWorldNormal": [
            0,
            0,
            1
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        },
        {
          "id": "tail",
          "name": "枪尾线缆口",
          "node": "AC_gun_cable_strain_relief",
          "faceNode": "AC_gun_cable_strain_relief",
          "domain": "EV_AC",
          "role": "cable-end",
          "pairFamily": "YHC_AC_TETHER_TEACHING_V1",
          "face": {
            "axis": "y",
            "side": "min"
          },
          "expectedWorldPosition": [
            0,
            -0.21250000316649675,
            -0.017999999225139618
          ],
          "expectedWorldNormal": [
            0,
            -1,
            0
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        },
        {
          "id": "park",
          "name": "机械停放接合面",
          "node": "AC_gun_mating_face",
          "faceNode": "AC_gun_mating_face",
          "domain": "DOCK",
          "role": "dock-plug",
          "pairFamily": "YHC_AC_DOCK_TEACHING_V1",
          "face": {
            "axis": "y",
            "side": "max"
          },
          "expectedWorldPosition": [
            0,
            -5.374354514670155e-10,
            0.11999999738956516
          ],
          "expectedWorldNormal": [
            0,
            0,
            1
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        }
      ],
      "source": "charging-catalog.js"
    },
    "ev-vehicle": {
      "id": "ev-vehicle",
      "name": "纯电乘用车（充电教学）",
      "url": "assets/ev-vehicle/ev-vehicle.glb",
      "page": "charging.html",
      "knowledge": {
        "principle": "交流电由车载充电机转换后用于给动力电池充电。这里不画车型真实针脚和内部线束。",
        "uses": [
          "讲解交流充电接口与车载充电机",
          "对比车载充电机与底盘动力电池的角色"
        ],
        "cautions": [
          "尺寸、位置、零件外观均为教学样机，不代表厂家车型或标准接头",
          "不具备电压、额定电流、协议、绝缘保护、碰撞或电池安全结论",
          "本版没有可挂接直流口；DC另行建模与验证"
        ],
        "sources": [
          "afdc-bev"
        ]
      },
      "ports": [
        {
          "id": "vehicle-ac-inlet",
          "name": "车辆交流复合入口",
          "node": "AC_dock_face",
          "faceNode": "AC_dock_face",
          "domain": "EV_AC",
          "role": "inlet",
          "pairFamily": "YHC_EV_AC_TEACHING_V1",
          "position": [
            0.961,
            0.87,
            -1.19
          ],
          "normal": [
            1,
            0,
            0
          ],
          "face": {
            "axis": "y",
            "side": "max"
          },
          "hideOnMate": "Charge flap",
          "conceptOnly": true
        }
      ],
      "source": "charging-catalog.js"
    },
    "dc-dual-exterior": {
      "id": "dc-dual-exterior",
      "name": "直流双枪充电柜",
      "url": "assets/charging-dc/dc-dual-exterior.glb",
      "page": "charging.html",
      "knowledge": {
        "principle": "直流充电柜在车外执行AC→DC转换，经直流枪送入车辆直流充电路径，不依赖车载OBC转换。",
        "uses": [
          "直流与交流转换位置对比",
          "双枪通道识别",
          "视频候选素材"
        ],
        "cautions": [
          "双枪仅两个连接通道，不代表双倍功率或同时满功率；额定、分配策略、并发能力未指定。",
          "内部模块仅展示职责和外观，未画真实母排/保护回路，不是PCS改名。",
          "无标准针脚、协议、额定电压电流功率，不能用于施工。",
          "DOCK只机械停放，EV_DC与EV_AC不得混接。",
          "托架/外壳几何不代表载荷、散热、绝缘或工程安全合格。"
        ],
        "sources": [
          "doe-nrel-handbook"
        ]
      },
      "ports": [
        {
          "id": "supply",
          "name": "交流输入",
          "node": "AC_supply_entry",
          "faceNode": "AC_supply_entry",
          "domain": "AC_SUPPLY",
          "role": "inlet",
          "pairFamily": "YHC_AC_SUPPLY_TEACHING_V1",
          "face": {
            "axis": "y",
            "side": "min"
          },
          "expectedWorldPosition": [
            0,
            0.18000000983973444,
            -0.2799999927033991
          ],
          "expectedWorldNormal": [
            0,
            0,
            -1
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        },
        {
          "id": "out-A",
          "name": "A枪直流出线口",
          "node": "DC_outlet_A",
          "faceNode": "DC_outlet_A",
          "domain": "EV_DC",
          "role": "cable-origin",
          "pairFamily": "YHC_DC_TETHER_TEACHING_V1",
          "face": {
            "axis": "y",
            "side": "max"
          },
          "expectedWorldPosition": [
            -0.2199999988079071,
            0.1800000044653803,
            0.2799999927033991
          ],
          "expectedWorldNormal": [
            0,
            0,
            1
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        },
        {
          "id": "dock-A",
          "name": "A枪机械座",
          "node": "Dock_A_seat",
          "faceNode": "Dock_A_seat",
          "domain": "DOCK",
          "role": "dock-seat",
          "pairFamily": "YHC_DC_DOCK_TEACHING_V1",
          "face": {
            "axis": "z",
            "side": "max"
          },
          "expectedWorldPosition": [
            -0.4300000071525574,
            1.059999942779541,
            0.1599999964237213
          ],
          "expectedWorldNormal": [
            0,
            0,
            1
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        },
        {
          "id": "out-B",
          "name": "B枪直流出线口",
          "node": "DC_outlet_B",
          "faceNode": "DC_outlet_B",
          "domain": "EV_DC",
          "role": "cable-origin",
          "pairFamily": "YHC_DC_TETHER_TEACHING_V1",
          "face": {
            "axis": "y",
            "side": "max"
          },
          "expectedWorldPosition": [
            0.2199999988079071,
            0.1800000044653803,
            0.2799999927033991
          ],
          "expectedWorldNormal": [
            0,
            0,
            1
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        },
        {
          "id": "dock-B",
          "name": "B枪机械座",
          "node": "Dock_B_seat",
          "faceNode": "Dock_B_seat",
          "domain": "DOCK",
          "role": "dock-seat",
          "pairFamily": "YHC_DC_DOCK_TEACHING_V1",
          "face": {
            "axis": "z",
            "side": "max"
          },
          "expectedWorldPosition": [
            0.4300000071525574,
            1.059999942779541,
            0.1599999964237213
          ],
          "expectedWorldNormal": [
            0,
            0,
            1
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        }
      ],
      "source": "charging-catalog.js"
    },
    "dc-charge-handle": {
      "id": "dc-charge-handle",
      "name": "直流充电枪教学外观",
      "url": "assets/charging-dc/dc-charge-handle.glb",
      "page": "charging.html",
      "knowledge": {
        "principle": "直流充电柜在车外执行AC→DC转换，经直流枪送入车辆直流充电路径，不依赖车载OBC转换。",
        "uses": [
          "直流与交流转换位置对比",
          "双枪通道识别",
          "视频候选素材"
        ],
        "cautions": [
          "双枪仅两个连接通道，不代表双倍功率或同时满功率；额定、分配策略、并发能力未指定。",
          "内部模块仅展示职责和外观，未画真实母排/保护回路，不是PCS改名。",
          "无标准针脚、协议、额定电压电流功率，不能用于施工。",
          "DOCK只机械停放，EV_DC与EV_AC不得混接。",
          "托架/外壳几何不代表载荷、散热、绝缘或工程安全合格。"
        ],
        "sources": [
          "doe-nrel-handbook"
        ]
      },
      "ports": [
        {
          "id": "vehicle",
          "name": "直流车辆接合面",
          "node": "DC_gun_mating_face",
          "faceNode": "DC_gun_mating_face",
          "domain": "EV_DC",
          "role": "plug",
          "pairFamily": "YHC_EV_DC_TEACHING_V1",
          "face": {
            "axis": "y",
            "side": "max"
          },
          "expectedWorldPosition": [
            0,
            -5.374354514670155e-10,
            0.14999999858165805
          ],
          "expectedWorldNormal": [
            0,
            0,
            1
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        },
        {
          "id": "tail",
          "name": "直流枪尾线缆口",
          "node": "DC_gun_strain_relief",
          "faceNode": "DC_gun_strain_relief",
          "domain": "EV_DC",
          "role": "cable-end",
          "pairFamily": "YHC_DC_TETHER_TEACHING_V1",
          "face": {
            "axis": "y",
            "side": "min"
          },
          "expectedWorldPosition": [
            0,
            -0.2500000037252903,
            -0.006000000052154064
          ],
          "expectedWorldNormal": [
            0,
            -1,
            0
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        },
        {
          "id": "park",
          "name": "机械停放面",
          "node": "DC_gun_mating_face",
          "faceNode": "DC_gun_mating_face",
          "domain": "DOCK",
          "role": "dock-plug",
          "pairFamily": "YHC_DC_DOCK_TEACHING_V1",
          "face": {
            "axis": "y",
            "side": "max"
          },
          "expectedWorldPosition": [
            0,
            -5.374354514670155e-10,
            0.14999999858165805
          ],
          "expectedWorldNormal": [
            0,
            0,
            1
          ],
          "pinoutVerified": false,
          "scope": "几何教学面；额定、标准针脚与协议未核验"
        }
      ],
      "source": "charging-catalog.js"
    },
    "ev-vehicle-dc": {
      "id": "ev-vehicle-dc",
      "name": "纯电乘用车（直流充电教学版）",
      "url": "assets/ev-vehicle-dc/ev-vehicle-dc.glb",
      "page": "charging.html",
      "knowledge": {
        "principle": "教学路径：外部直流设备→车辆直流入口→动力电池。OBC 仅用于对比交流路径，并非直流必经；未绘真实内部线束、接触器与保护。",
        "uses": [
          "讲解交流与直流路径区别",
          "同轴挂接专用教学直流枪"
        ],
        "cautions": [
          "非标准接头、非真实厂家车型、不含针脚或协议",
          "不能据此推导兼容性、额定电压电流或电池/整车安全",
          "AC 与 DC 外观是独立变体，不是同车同时双口"
        ],
        "sources": [
          "afdc-bev",
          "afdc-dc-route"
        ]
      },
      "ports": [
        {
          "id": "vehicle-dc-inlet",
          "name": "车辆直流复合入口",
          "node": "DC_dock_face",
          "faceNode": "DC_dock_face",
          "domain": "EV_DC",
          "role": "inlet",
          "pairFamily": "YHC_EV_DC_TEACHING_V1",
          "position": [
            0.961,
            0.87,
            -1.19
          ],
          "normal": [
            1,
            0,
            0
          ],
          "face": {
            "axis": "y",
            "side": "max"
          },
          "hideOnMate": "DC charge flap",
          "conceptOnly": true
        }
      ],
      "source": "charging-catalog.js"
    },
    "wind-exterior": {
      "id": "wind-exterior",
      "name": "带齿轮箱风机教学外观",
      "url": "assets/wind-turbine/wind-exterior.glb",
      "page": "wind.html",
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
      "source": "wind-catalog.js"
    },
    "wind-converter": {
      "id": "wind-converter",
      "name": "风电全功率变流柜（教学示意）",
      "url": "assets/wind-converter/wind-converter.glb",
      "page": "wind.html",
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
      "source": "wind-catalog.js"
    },
    "transformer-exterior": {
      "id": "transformer-exterior",
      "name": "单相两绕组芯式变压器教学外观",
      "url": "assets/hv-transformer/transformer-exterior.glb",
      "page": "hv.html",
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
      "source": "hv-catalog.js"
    },
    "bushing": {
      "id": "bushing",
      "name": "贯穿套管教学单元",
      "url": "assets/hv-transformer/bushing.glb",
      "page": "hv.html",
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
      "source": "hv-catalog.js"
    },
    "post-insulator": {
      "id": "post-insulator",
      "name": "母线支柱绝缘子教学单元",
      "url": "assets/hv-transformer/post-insulator.glb",
      "page": "hv.html",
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
      "ports": [],
      "source": "hv-catalog.js"
    },
    "hv-disconnector": {
      "id": "hv-disconnector",
      "name": "单极隔离开关（教学示意）",
      "url": "assets/hv-switchgear/hv-disconnector.glb",
      "page": "hv.html",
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
      "source": "hv-catalog.js"
    },
    "hv-vacuum-breaker": {
      "id": "hv-vacuum-breaker",
      "name": "单极真空断路器（教学示意）",
      "url": "assets/hv-switchgear/hv-vacuum-breaker.glb",
      "page": "hv.html",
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
      "source": "hv-catalog.js"
    },
    "hv-current-transformer": {
      "id": "hv-current-transformer",
      "name": "电磁式电流互感器 CT（教学示意）",
      "url": "assets/hv-switchgear/hv-current-transformer.glb",
      "page": "hv.html",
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
      "source": "hv-catalog.js"
    },
    "hv-voltage-transformer": {
      "id": "hv-voltage-transformer",
      "name": "电磁式电压互感器 VT（教学示意）",
      "url": "assets/hv-switchgear/hv-voltage-transformer.glb",
      "page": "hv.html",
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
      "source": "hv-catalog.js"
    },
    "dc-combiner": {
      "id": "dc-combiner",
      "name": "直流汇流箱",
      "url": "assets/dc-combiner.glb",
      "page": "electrical.html",
      "knowledge": {
        "summary": "源模型有六个电缆接头及正负标注，本批标定首对接头真实出口。其余输入输出回路和内部汇流结构未建立；不推断设备额定参数。",
        "cautions": [
          "仅概念/教学资产，不是厂家接线说明；额定电压、电流、相序、保护、接地、线径和施工条件均未核验。",
          "源概念锚点与接头出口相距约7.5mm，本批用真实接头出口表面绑定替代固定锚点。",
          "端口有正负示意，不代表已确认回路方向或可把两台汇流箱直接并联。"
        ]
      },
      "ports": [
        {
          "id": "dc-positive",
          "name": "直流正极接头（源模型标注）",
          "type": "DC+",
          "node": "Cable gland",
          "geometryBinding": {
            "kind": "mesh-surface",
            "axis": "y",
            "side": "min"
          },
          "physicalStatus": "actual-mesh-outlet",
          "sourceEvidence": "existing GLB geometry / source build script",
          "domain": "DC",
          "polarityEvidence": "source-label-and-build-script",
          "sourceAnchor": "ANCHOR_dc_positive"
        },
        {
          "id": "dc-negative",
          "name": "直流负极接头（源模型标注）",
          "type": "DC-",
          "node": "Cable gland.001",
          "geometryBinding": {
            "kind": "mesh-surface",
            "axis": "y",
            "side": "min"
          },
          "physicalStatus": "actual-mesh-outlet",
          "sourceEvidence": "existing GLB geometry / source build script",
          "domain": "DC",
          "polarityEvidence": "source-label-and-build-script",
          "sourceAnchor": "ANCHOR_dc_negative"
        }
      ],
      "source": "electrical-catalog.js"
    },
    "inverter": {
      "id": "inverter",
      "name": "光伏逆变器",
      "url": "inverter.glb",
      "page": "electrical.html",
      "source": "pv-application-core.js",
      "knowledge": {}
    },
    "ac-distribution": {
      "id": "ac-distribution",
      "name": "交流配电柜",
      "url": "assets/ac-distribution.glb",
      "page": "electrical.html",
      "knowledge": {
        "summary": "进出区域来自源GLB概念ANCHOR，不存在已确认的实体接头或厂家接线柱。可用于交流束状关系展示，不代表逐芯接线。",
        "cautions": [
          "仅概念/教学资产，不是厂家接线说明；额定电压、电流、相序、保护、接地、线径和施工条件均未核验。",
          "没有L/N/PE分立端子证据，不能自动生成相线、中性线及保护接地接线。"
        ]
      },
      "ports": [
        {
          "id": "ac-input",
          "name": "交流输入区域（概念）",
          "type": "AC",
          "node": "ANCHOR_ac_input",
          "geometryBinding": {
            "kind": "anchor"
          },
          "physicalStatus": "conceptual-anchor-not-terminal",
          "sourceEvidence": "GLB ANCHOR extras: conceptual external attachment point, not terminal specification",
          "domain": "AC",
          "direction": "input"
        },
        {
          "id": "ac-output",
          "name": "交流输出区域（概念）",
          "type": "AC",
          "node": "ANCHOR_ac_output",
          "geometryBinding": {
            "kind": "anchor"
          },
          "physicalStatus": "conceptual-anchor-not-terminal",
          "sourceEvidence": "GLB ANCHOR extras: conceptual external attachment point, not terminal specification",
          "domain": "AC",
          "direction": "output"
        }
      ],
      "source": "electrical-catalog.js"
    },
    "energy-meter": {
      "id": "energy-meter",
      "name": "电能计量表",
      "url": "assets/energy-meter.glb",
      "page": "electrical.html",
      "knowledge": {
        "summary": "模型有五根尾线，但源资料未给出端子功能；测量ANCHOR不能替代电表端序。未知状态不生成连接。",
        "cautions": [
          "仅概念/教学资产，不是厂家接线说明；额定电压、电流、相序、保护、接地、线径和施工条件均未核验。",
          "未确定直入式/互感器式、CT/PT、相制、极性及计量边界，禁止由外观猜测接线。"
        ]
      },
      "ports": [
        {
          "id": "measurement",
          "name": "测量概念点（端序未知）",
          "type": "unknown",
          "node": "ANCHOR_measurement",
          "geometryBinding": {
            "kind": "anchor"
          },
          "physicalStatus": "conceptual-anchor-not-terminal",
          "sourceEvidence": "GLB ANCHOR extras: conceptual external attachment point, not terminal specification",
          "domain": "AC",
          "polarityEvidence": "unverified-terminal-order"
        }
      ],
      "source": "electrical-catalog.js"
    },
    "box-transformer": {
      "id": "box-transformer",
      "name": "箱式变压器",
      "url": "assets/box-transformer.glb",
      "page": "electrical.html",
      "knowledge": {
        "summary": "MV/LV仅来自源模型侧别命名，不代表已知额定电压、变比或接线组别。接口位置为概念区域，未标定实物端子。",
        "cautions": [
          "仅概念/教学资产，不是厂家接线说明；额定电压、电流、相序、保护、接地、线径和施工条件均未核验。",
          "中压/低压侧不可直接外部短接；本批类型检查会拒绝不同侧别。",
          "同为AC不表示具备可直接连接的电压、相制或保护条件。"
        ]
      },
      "ports": [
        {
          "id": "medium-voltage",
          "name": "中压侧接入区域（概念）",
          "type": "AC",
          "node": "ANCHOR_medium_voltage",
          "geometryBinding": {
            "kind": "anchor"
          },
          "physicalStatus": "conceptual-anchor-not-terminal",
          "sourceEvidence": "GLB ANCHOR extras: conceptual external attachment point, not terminal specification",
          "domain": "AC",
          "voltageClass": "MV"
        },
        {
          "id": "low-voltage",
          "name": "低压侧接入区域（概念）",
          "type": "AC",
          "node": "ANCHOR_low_voltage",
          "geometryBinding": {
            "kind": "anchor"
          },
          "physicalStatus": "conceptual-anchor-not-terminal",
          "sourceEvidence": "GLB ANCHOR extras: conceptual external attachment point, not terminal specification",
          "domain": "AC",
          "voltageClass": "LV"
        }
      ],
      "source": "electrical-catalog.js"
    },
    "module": {
      "id": "module",
      "name": "光伏组件组串",
      "url": "module.glb",
      "page": "index.html",
      "source": "pv-application-core.js",
      "knowledge": {
        "cautions": [
          "组串数量仅示意，不能据此推断额定。"
        ]
      }
    }
  },
  "scenes": [
    {
      "id": "pv",
      "name": "光伏屋顶",
      "page": "household.html",
      "scope": "直流双线示意＋交流单线；不绘内部逆变桥。",
      "source": "pv-application-core.js",
      "nodes": [
        {
          "id": "pv-array",
          "name": "光伏组串",
          "type": "pv",
          "assetId": "module",
          "x": 100,
          "y": 170,
          "note": ""
        },
        {
          "id": "pv-inv",
          "name": "逆变器",
          "type": "converter",
          "assetId": "inverter",
          "x": 400,
          "y": 170,
          "note": ""
        },
        {
          "id": "pv-ac",
          "name": "交流配电柜",
          "type": "cabinet",
          "assetId": "ac-distribution",
          "x": 700,
          "y": 170,
          "note": ""
        }
      ],
      "edges": [
        {
          "id": "pv-string-positive",
          "from": "pv-array",
          "to": "pv-inv",
          "domain": "DC+",
          "kind": "teaching-route",
          "relationKind": "teaching-route",
          "note": "串端正极，不是组件串间同极连接",
          "source": "string-positive",
          "physicalConnection": false
        },
        {
          "id": "pv-string-negative",
          "from": "pv-array",
          "to": "pv-inv",
          "domain": "DC−",
          "kind": "teaching-route",
          "relationKind": "teaching-route",
          "note": "串端负极",
          "source": "string-negative",
          "physicalConnection": false
        },
        {
          "id": "pv-ac-feeder",
          "from": "pv-inv",
          "to": "pv-ac",
          "domain": "AC_BUNDLE",
          "kind": "teaching-route",
          "relationKind": "teaching-route",
          "note": "交流束单线，不代表相序",
          "source": "ac-feeder",
          "physicalConnection": false
        }
      ],
      "missing": [
        "未展开组件间正负串联及内部逆变桥",
        "配电柜内部/并网保护未建"
      ]
    },
    {
      "id": "storage",
      "name": "储能",
      "page": "storage-application.html",
      "scope": "直流双线＋交流单线；充放双向为原理，不是预测电流。",
      "source": "storage-application-core.js",
      "nodes": [
        {
          "id": "battery",
          "name": "电池柜",
          "type": "battery",
          "assetId": "storage-cabinet",
          "x": 100,
          "y": 170,
          "note": ""
        },
        {
          "id": "pcs",
          "name": "双向PCS",
          "type": "converter",
          "assetId": "storage-pcs",
          "x": 400,
          "y": 170,
          "note": ""
        },
        {
          "id": "storage-ac",
          "name": "交流配电柜",
          "type": "cabinet",
          "assetId": "ac-distribution",
          "x": 700,
          "y": 170,
          "note": ""
        }
      ],
      "edges": [
        {
          "id": "storage-dc-positive",
          "from": "battery",
          "to": "pcs",
          "domain": "DC+",
          "kind": "teaching-route",
          "relationKind": "teaching-route",
          "note": "",
          "source": "",
          "physicalConnection": false
        },
        {
          "id": "storage-dc-negative",
          "from": "battery",
          "to": "pcs",
          "domain": "DC−",
          "kind": "teaching-route",
          "relationKind": "teaching-route",
          "note": "",
          "source": "",
          "physicalConnection": false
        },
        {
          "id": "pcs-ac-feeder",
          "from": "pcs",
          "to": "storage-ac",
          "domain": "AC_BUNDLE",
          "kind": "teaching-route",
          "relationKind": "teaching-route",
          "note": "",
          "source": "",
          "physicalConnection": false
        }
      ],
      "missing": [
        "柜面为派生显示端，柜内到簇/模组/电芯未建",
        "PCS内部与配电内部未贯通；PE/通信未接"
      ]
    },
    {
      "id": "ac",
      "name": "交流充电",
      "page": "charging-application.html",
      "scope": "交流束单线；虚线只解释车内转换，不代表已建接线。",
      "source": "charging-application-core.js",
      "nodes": [
        {
          "id": "ac-evse",
          "name": "交流壁挂桩",
          "type": "cabinet",
          "assetId": "ac-wallbox-exterior",
          "x": 85,
          "y": 170,
          "note": ""
        },
        {
          "id": "ac-gun",
          "name": "交流充电枪",
          "type": "plug",
          "assetId": "ac-charge-handle",
          "x": 310,
          "y": 170,
          "note": ""
        },
        {
          "id": "obc",
          "name": "车载OBC",
          "type": "converter",
          "assetId": "ev-vehicle",
          "x": 545,
          "y": 170,
          "note": "车内交流转直流"
        },
        {
          "id": "ac-battery",
          "name": "车辆电池",
          "type": "battery",
          "assetId": "ev-vehicle",
          "x": 780,
          "y": 170,
          "note": ""
        }
      ],
      "edges": [
        {
          "id": "evse-to-gun-tether",
          "from": "ac-evse",
          "to": "ac-gun",
          "domain": "EV_AC",
          "kind": "teaching-route",
          "relationKind": "teaching-route",
          "note": "",
          "source": "",
          "physicalConnection": false
        },
        {
          "id": "ac-inlet-obc-semantic",
          "from": "ac-gun",
          "to": "obc",
          "domain": "EV_AC",
          "kind": "semantic",
          "relationKind": "semantic",
          "note": "枪车接合是教学界面，内部实际导线未建",
          "source": "",
          "physicalConnection": false
        },
        {
          "id": "obc-battery-semantic",
          "from": "obc",
          "to": "ac-battery",
          "domain": "DC",
          "kind": "semantic",
          "relationKind": "semantic",
          "note": "仅原理：AC/DC转换在车内",
          "source": "",
          "physicalConnection": false
        }
      ],
      "missing": [
        "电网到壁挂桩未建",
        "车内OBC至电池实线/针脚/协议未建"
      ]
    },
    {
      "id": "dc",
      "name": "直流双枪",
      "page": "dc-application.html",
      "scope": "两条独立直流通道单线；复合线不展开正负，非双倍功率。",
      "source": "dc-application-core.js",
      "nodes": [
        {
          "id": "dc-cab",
          "name": "DC双枪柜",
          "type": "converter",
          "assetId": "dc-dual-exterior",
          "x": 100,
          "y": 230,
          "note": "AC/DC转换在柜内，内部线未建"
        },
        {
          "id": "gun-a",
          "name": "A枪",
          "type": "plug",
          "assetId": "dc-charge-handle",
          "x": 400,
          "y": 120,
          "note": ""
        },
        {
          "id": "gun-b",
          "name": "B枪",
          "type": "plug",
          "assetId": "dc-charge-handle",
          "x": 400,
          "y": 340,
          "note": ""
        },
        {
          "id": "vehicle-a",
          "name": "A车电池",
          "type": "battery",
          "assetId": "ev-vehicle-dc",
          "x": 730,
          "y": 120,
          "note": "直流入口不经OBC"
        },
        {
          "id": "vehicle-b",
          "name": "B车电池",
          "type": "battery",
          "assetId": "ev-vehicle-dc",
          "x": 730,
          "y": 340,
          "note": "直流入口不经OBC"
        }
      ],
      "edges": [
        {
          "id": "dc-tether-A",
          "from": "dc-cab",
          "to": "gun-a",
          "domain": "EV_DC",
          "kind": "teaching-route",
          "relationKind": "teaching-route",
          "note": "",
          "source": "",
          "physicalConnection": false
        },
        {
          "id": "dc-tether-B",
          "from": "dc-cab",
          "to": "gun-b",
          "domain": "EV_DC",
          "kind": "teaching-route",
          "relationKind": "teaching-route",
          "note": "",
          "source": "",
          "physicalConnection": false
        },
        {
          "id": "dc-A-internal",
          "from": "gun-a",
          "to": "vehicle-a",
          "domain": "DC",
          "kind": "semantic",
          "relationKind": "semantic",
          "note": "车内电池链未建；不经OBC",
          "source": "",
          "physicalConnection": false
        },
        {
          "id": "dc-B-internal",
          "from": "gun-b",
          "to": "vehicle-b",
          "domain": "DC",
          "kind": "semantic",
          "relationKind": "semantic",
          "note": "车内电池链未建；不经OBC",
          "source": "",
          "physicalConnection": false
        }
      ],
      "missing": [
        "双枪功率分配和同时满功率未定义",
        "枪座DOCK为机械，未绘成导线",
        "上游AC供电未建"
      ]
    },
    {
      "id": "wind",
      "name": "风电全功率",
      "page": "wind-application.html",
      "scope": "发电机侧/网侧交流单线；变流器内部仅原理链。",
      "source": "wind-application-core.js",
      "nodes": [
        {
          "id": "turbine",
          "name": "齿轮箱风机",
          "type": "wind",
          "assetId": "wind-exterior",
          "x": 90,
          "y": 170,
          "note": ""
        },
        {
          "id": "wind-converter",
          "name": "全功率变流柜",
          "type": "converter",
          "assetId": "wind-converter",
          "x": 370,
          "y": 170,
          "note": "机侧AC→DC环节→网侧AC；非DFIG"
        },
        {
          "id": "transformer",
          "name": "箱变",
          "type": "transformer",
          "assetId": "box-transformer",
          "x": 650,
          "y": 170,
          "note": ""
        },
        {
          "id": "grid",
          "name": "并网边界",
          "type": "grid",
          "assetId": null,
          "x": 850,
          "y": 170,
          "note": "语义边界，无电压/保护参数"
        }
      ],
      "edges": [
        {
          "id": "wind-gen-feeder",
          "from": "turbine",
          "to": "wind-converter",
          "domain": "GEN_VARIABLE_AC",
          "kind": "teaching-route",
          "relationKind": "teaching-route",
          "note": "",
          "source": "",
          "physicalConnection": false
        },
        {
          "id": "wind-grid-lv-feeder",
          "from": "wind-converter",
          "to": "transformer",
          "domain": "GRID_AC",
          "kind": "teaching-route",
          "relationKind": "teaching-route",
          "note": "",
          "source": "",
          "physicalConnection": false
        },
        {
          "id": "MV_to_grid_semantic_not_physical",
          "from": "transformer",
          "to": "grid",
          "domain": "MV_CONCEPT",
          "kind": "semantic",
          "relationKind": "semantic",
          "note": "中压侧只有语义边界非实际高压电缆",
          "source": "",
          "physicalConnection": false
        }
      ],
      "missing": [
        "风机内引下线/变流器内部实际线路未建",
        "无发电机定子直接并网旁路",
        "箱变接收面为派生显示面"
      ]
    },
    {
      "id": "hv",
      "name": "集配电双导体",
      "page": "grid-application.html",
      "scope": "单相主/返回双导体；CT/VT各自测量负担，变压器二次独立负载。磁耦合不是导线。",
      "source": "grid-application-core.js",
      "nodes": [
        {
          "id": "reference-source",
          "name": "参考交流源",
          "type": "source",
          "assetId": null,
          "x": 75,
          "y": 150,
          "note": "单相双导体教学；额定/参数未定义"
        },
        {
          "id": "disconnector",
          "name": "隔离开关",
          "type": "switch",
          "assetId": "hv-disconnector",
          "x": 310,
          "y": 150,
          "note": "单相双导体教学；额定/参数未定义"
        },
        {
          "id": "breaker",
          "name": "断路器",
          "type": "breaker",
          "assetId": "hv-vacuum-breaker",
          "x": 530,
          "y": 150,
          "note": "单相双导体教学；额定/参数未定义"
        },
        {
          "id": "ct",
          "name": "电流互感器CT",
          "type": "ct",
          "assetId": "hv-current-transformer",
          "x": 750,
          "y": 150,
          "note": "单相双导体教学；额定/参数未定义"
        },
        {
          "id": "primary-junction",
          "name": "主侧分支点",
          "type": "junction",
          "assetId": null,
          "x": 970,
          "y": 150,
          "note": "单相双导体教学；额定/参数未定义"
        },
        {
          "id": "return-junction",
          "name": "返回导体分支",
          "type": "junction",
          "assetId": null,
          "x": 970,
          "y": 440,
          "note": "单相双导体教学；额定/参数未定义"
        },
        {
          "id": "transformer",
          "name": "两绕组变压器",
          "type": "transformer",
          "assetId": "transformer-exterior",
          "x": 1200,
          "y": 240,
          "note": "单相双导体教学；额定/参数未定义"
        },
        {
          "id": "secondary-load",
          "name": "独立二次负载",
          "type": "load",
          "assetId": null,
          "x": 1470,
          "y": 240,
          "note": "单相双导体教学；额定/参数未定义"
        },
        {
          "id": "ct-burden",
          "name": "CT独立测量负担",
          "type": "meter",
          "assetId": null,
          "x": 750,
          "y": 400,
          "note": "单相双导体教学；额定/参数未定义"
        },
        {
          "id": "vt",
          "name": "电压互感器VT",
          "type": "vt",
          "assetId": "hv-voltage-transformer",
          "x": 970,
          "y": 650,
          "note": "单相双导体教学；额定/参数未定义"
        },
        {
          "id": "vt-meter",
          "name": "VT独立测量负担",
          "type": "meter",
          "assetId": null,
          "x": 1280,
          "y": 670,
          "note": "单相双导体教学；额定/参数未定义"
        }
      ],
      "edges": [
        {
          "id": "primary-source-to-isolator",
          "source": "primary-source-to-isolator",
          "from": "reference-source",
          "to": "disconnector",
          "fromPort": "reference-source:1",
          "toPort": "disconnector:pivot-terminal",
          "domain": "PRIMARY_AC",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              120,
              150
            ],
            [
              265,
              150
            ]
          ]
        },
        {
          "id": "isolator-to-breaker",
          "source": "isolator-to-breaker",
          "from": "disconnector",
          "to": "breaker",
          "fromPort": "disconnector:jaw-terminal",
          "toPort": "breaker:upper-terminal",
          "domain": "PRIMARY_AC",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              355,
              150
            ],
            [
              485,
              150
            ]
          ]
        },
        {
          "id": "breaker-to-ct",
          "source": "breaker-to-ct",
          "from": "breaker",
          "to": "ct",
          "fromPort": "breaker:lower-terminal",
          "toPort": "ct:primary-left",
          "domain": "PRIMARY_AC",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              575,
              150
            ],
            [
              705,
              150
            ]
          ]
        },
        {
          "id": "ct-to-junction",
          "source": "ct-to-junction",
          "from": "ct",
          "to": "primary-junction",
          "fromPort": "ct:primary-right",
          "toPort": "primary-junction",
          "domain": "PRIMARY_AC",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              795,
              150
            ],
            [
              970,
              150
            ]
          ]
        },
        {
          "id": "junction-to-primary1",
          "source": "junction-to-primary1",
          "from": "primary-junction",
          "to": "transformer",
          "fromPort": "primary-junction",
          "toPort": "transformer:primary-1",
          "domain": "PRIMARY_AC",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              970,
              150
            ],
            [
              1100,
              150
            ],
            [
              1100,
              210
            ],
            [
              1150,
              210
            ]
          ]
        },
        {
          "id": "reference-return",
          "source": "reference-return",
          "from": "reference-source",
          "to": "return-junction",
          "fromPort": "reference-source:2",
          "toPort": "return-junction",
          "domain": "PRIMARY_AC",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              75,
              200
            ],
            [
              75,
              440
            ],
            [
              970,
              440
            ]
          ]
        },
        {
          "id": "return-to-primary2",
          "source": "return-to-primary2",
          "from": "return-junction",
          "to": "transformer",
          "fromPort": "return-junction",
          "toPort": "transformer:primary-2",
          "domain": "PRIMARY_AC",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              970,
              440
            ],
            [
              1100,
              440
            ],
            [
              1100,
              270
            ],
            [
              1150,
              270
            ]
          ]
        },
        {
          "id": "vt-primary-branch",
          "source": "vt-primary-branch",
          "from": "primary-junction",
          "to": "vt",
          "fromPort": "primary-junction",
          "toPort": "vt:primary-tap-left",
          "domain": "PRIMARY_AC",
          "kind": "teaching-route",
          "relationKind": "measurement-branch",
          "physicalConnection": false,
          "rating": null,
          "note": "VT跨主/返回导体并联取样，不串入主功率路径",
          "path": [
            [
              970,
              150
            ],
            [
              900,
              150
            ],
            [
              900,
              600
            ],
            [
              940,
              600
            ]
          ]
        },
        {
          "id": "vt-return-branch",
          "source": "vt-return-branch",
          "from": "return-junction",
          "to": "vt",
          "fromPort": "return-junction",
          "toPort": "vt:primary-tap-right",
          "domain": "PRIMARY_AC",
          "kind": "teaching-route",
          "relationKind": "measurement-branch",
          "physicalConnection": false,
          "rating": null,
          "note": "VT跨主/返回导体并联取样，不串入主功率路径",
          "path": [
            [
              970,
              440
            ],
            [
              1000,
              440
            ],
            [
              1000,
              600
            ]
          ]
        },
        {
          "id": "secondary-load1",
          "source": "secondary-load1",
          "from": "transformer",
          "to": "secondary-load",
          "fromPort": "transformer:secondary-1",
          "toPort": "secondary-load:1",
          "domain": "SECONDARY_AC",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              1250,
              210
            ],
            [
              1420,
              210
            ]
          ]
        },
        {
          "id": "secondary-load2",
          "source": "secondary-load2",
          "from": "transformer",
          "to": "secondary-load",
          "fromPort": "transformer:secondary-2",
          "toPort": "secondary-load:2",
          "domain": "SECONDARY_AC",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              1250,
              270
            ],
            [
              1420,
              270
            ]
          ]
        },
        {
          "id": "ct-burden1",
          "source": "ct-burden1",
          "from": "ct",
          "to": "ct-burden",
          "fromPort": "ct:measurement-left",
          "toPort": "ct-burden:1",
          "domain": "CT_SECONDARY",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              730,
              195
            ],
            [
              730,
              355
            ]
          ]
        },
        {
          "id": "ct-burden2",
          "source": "ct-burden2",
          "from": "ct",
          "to": "ct-burden",
          "fromPort": "ct:measurement-right",
          "toPort": "ct-burden:2",
          "domain": "CT_SECONDARY",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              770,
              195
            ],
            [
              770,
              355
            ]
          ]
        },
        {
          "id": "vt-meter1",
          "source": "vt-meter1",
          "from": "vt",
          "to": "vt-meter",
          "fromPort": "vt:measurement-left",
          "toPort": "vt-meter:1",
          "domain": "VT_SECONDARY",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              1020,
              650
            ],
            [
              1230,
              650
            ]
          ]
        },
        {
          "id": "vt-meter2",
          "source": "vt-meter2",
          "from": "vt",
          "to": "vt-meter",
          "fromPort": "vt:measurement-right",
          "toPort": "vt-meter:2",
          "domain": "VT_SECONDARY",
          "kind": "teaching-route",
          "relationKind": "conductor-link",
          "physicalConnection": false,
          "rating": null,
          "note": "实际导出教学连接记录，不证明通电、额定匹配或工程合格",
          "path": [
            [
              1020,
              690
            ],
            [
              1230,
              690
            ]
          ]
        }
      ],
      "ports": [
        {
          "id": "transformer:primary-1",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            1150,
            210
          ]
        },
        {
          "id": "transformer:primary-2",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            1150,
            270
          ]
        },
        {
          "id": "transformer:secondary-1",
          "domain": "SECONDARY_AC",
          "diagramPosition": [
            1250,
            210
          ]
        },
        {
          "id": "transformer:secondary-2",
          "domain": "SECONDARY_AC",
          "diagramPosition": [
            1250,
            270
          ]
        },
        {
          "id": "disconnector:pivot-terminal",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            265,
            150
          ]
        },
        {
          "id": "disconnector:jaw-terminal",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            355,
            150
          ]
        },
        {
          "id": "breaker:upper-terminal",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            485,
            150
          ]
        },
        {
          "id": "breaker:lower-terminal",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            575,
            150
          ]
        },
        {
          "id": "ct:primary-left",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            705,
            150
          ]
        },
        {
          "id": "ct:primary-right",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            795,
            150
          ]
        },
        {
          "id": "ct:measurement-left",
          "domain": "CT_SECONDARY",
          "diagramPosition": [
            730,
            195
          ]
        },
        {
          "id": "ct:measurement-right",
          "domain": "CT_SECONDARY",
          "diagramPosition": [
            770,
            195
          ]
        },
        {
          "id": "vt:primary-tap-left",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            940,
            600
          ]
        },
        {
          "id": "vt:primary-tap-right",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            1000,
            600
          ]
        },
        {
          "id": "vt:measurement-left",
          "domain": "VT_SECONDARY",
          "diagramPosition": [
            1020,
            650
          ]
        },
        {
          "id": "vt:measurement-right",
          "domain": "VT_SECONDARY",
          "diagramPosition": [
            1020,
            690
          ]
        },
        {
          "id": "reference-source:1",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            120,
            150
          ]
        },
        {
          "id": "reference-source:2",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            75,
            200
          ]
        },
        {
          "id": "secondary-load:1",
          "domain": "SECONDARY_AC",
          "diagramPosition": [
            1420,
            210
          ]
        },
        {
          "id": "secondary-load:2",
          "domain": "SECONDARY_AC",
          "diagramPosition": [
            1420,
            270
          ]
        },
        {
          "id": "ct-burden:1",
          "domain": "CT_SECONDARY",
          "diagramPosition": [
            730,
            355
          ]
        },
        {
          "id": "ct-burden:2",
          "domain": "CT_SECONDARY",
          "diagramPosition": [
            770,
            355
          ]
        },
        {
          "id": "vt-meter:1",
          "domain": "VT_SECONDARY",
          "diagramPosition": [
            1230,
            650
          ]
        },
        {
          "id": "vt-meter:2",
          "domain": "VT_SECONDARY",
          "diagramPosition": [
            1230,
            690
          ]
        },
        {
          "id": "primary-junction",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            970,
            150
          ]
        },
        {
          "id": "return-junction",
          "domain": "PRIMARY_AC",
          "diagramPosition": [
            970,
            440
          ]
        }
      ],
      "internalRelations": [
        {
          "id": "isolator-internal",
          "from": "disconnector:pivot-terminal",
          "to": "disconnector:jaw-terminal",
          "kind": "state-gated teaching continuity",
          "closed": true,
          "physicalContinuityVerified": false
        },
        {
          "id": "vcb-internal",
          "from": "breaker:upper-terminal",
          "to": "breaker:lower-terminal",
          "kind": "state-gated teaching continuity; contacts not loaded",
          "closed": true,
          "physicalContinuityVerified": false
        },
        {
          "id": "ct-through",
          "from": "ct:primary-left",
          "to": "ct:primary-right",
          "kind": "primary through-conductor teaching",
          "physicalContinuityVerified": false
        },
        {
          "id": "transformer-coupling",
          "primary": [
            "transformer:primary-1",
            "transformer:primary-2"
          ],
          "secondary": [
            "transformer:secondary-1",
            "transformer:secondary-2"
          ],
          "kind": "magnetic-coupling-not-galvanic",
          "internalLeadsBuilt": false
        },
        {
          "id": "vt-coupling",
          "primary": [
            "vt:primary-tap-left",
            "vt:primary-tap-right"
          ],
          "secondary": [
            "vt:measurement-left",
            "vt:measurement-right"
          ],
          "kind": "parallel-voltage-sampling-not-primary-series"
        },
        {
          "id": "ct-sensing",
          "primary": [
            "ct:primary-left",
            "ct:primary-right"
          ],
          "secondary": [
            "ct:measurement-left",
            "ct:measurement-right"
          ],
          "kind": "magnetic-current-sensing-not-shared-power-terminal"
        }
      ],
      "rating": null,
      "reviewStatus": "V29组合来源稳定，独立工程合格未声明",
      "missing": [
        "变压器内部引线未建，原理磁耦合不代表两侧导电连通",
        "额定/组别/保护/测量负担参数未知；不是现场操作图",
        "开关状态无新快照时未知，勿据静态图操作"
      ],
      "width": 1600,
      "height": 850
    }
  ]
};
