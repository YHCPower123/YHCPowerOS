export const chargingCatalog=[
  {
    "id": "ac-wallbox-exterior",
    "name": "交流壁挂供电设备",
    "url": "assets/charging-evse/ac-wallbox-exterior.glb",
    "detailUrl": "assets/charging-evse/ac-wallbox-interior.glb",
    "parts": [
      {
        "id": "wall",
        "name": "教学参考墙",
        "match": [
          "Teaching wall"
        ],
        "layer": "exterior",
        "meaning": "教学参考墙教学外观；不代表厂家规格。"
      },
      {
        "id": "backplate",
        "name": "壁装背板",
        "match": [
          "Wall mounting"
        ],
        "layer": "exterior",
        "meaning": "壁装背板教学外观；不代表厂家规格。"
      },
      {
        "id": "shell",
        "name": "壳体",
        "match": [
          "EVSE back",
          "EVSE side",
          "EVSE end"
        ],
        "layer": "exterior",
        "meaning": "壳体教学外观；不代表厂家规格。"
      },
      {
        "id": "cover",
        "name": "可隐藏前盖",
        "match": [
          "EVSE removable front",
          "Status panel",
          "Status light",
          "Front cover screw",
          "AC display marking"
        ],
        "layer": "exterior",
        "meaning": "可隐藏前盖教学外观；不代表厂家规格。"
      },
      {
        "id": "input",
        "name": "交流供电入口",
        "match": [
          "AC supply entry"
        ],
        "layer": "exterior",
        "meaning": "交流供电入口教学外观；不代表厂家规格。"
      },
      {
        "id": "output",
        "name": "交流枪线出口",
        "match": [
          "AC cable outlet"
        ],
        "layer": "exterior",
        "meaning": "交流枪线出口教学外观；不代表厂家规格。"
      },
      {
        "id": "dock",
        "name": "机械枪座",
        "match": [
          "Gun dock"
        ],
        "layer": "exterior",
        "meaning": "机械枪座教学外观；不代表厂家规格。"
      },
      {
        "id": "mount",
        "name": "内部安装板与DIN托轨",
        "match": [
          "Internal mounting",
          "DIN support"
        ],
        "layer": "interior",
        "meaning": "内部安装板与DIN托轨教学外观；不代表厂家规格。"
      },
      {
        "id": "switch",
        "name": "开关与拨杆外观",
        "match": [
          "Switch"
        ],
        "layer": "interior",
        "meaning": "开关与拨杆外观教学外观；不代表厂家规格。"
      },
      {
        "id": "contactor",
        "name": "接触器与端子遮盖外观",
        "match": [
          "Contactor"
        ],
        "layer": "interior",
        "meaning": "接触器与端子遮盖外观教学外观；不代表厂家规格。"
      },
      {
        "id": "control",
        "name": "控制板与支柱",
        "match": [
          "PCB mounting",
          "EVSE control",
          "Controller chip",
          "Control connector"
        ],
        "layer": "interior",
        "meaning": "控制板与支柱教学外观；不代表厂家规格。"
      }
    ],
    "shellPartIds": [
      "cover"
    ],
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
    "video": {
      "shots": [
        {
          "id": "ac-wallbox-exterior-wall",
          "title": "教学参考墙",
          "parts": [
            "wall"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-wallbox-exterior-backplate",
          "title": "壁装背板",
          "parts": [
            "backplate"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-wallbox-exterior-shell",
          "title": "壳体",
          "parts": [
            "shell"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-wallbox-exterior-cover",
          "title": "可隐藏前盖",
          "parts": [
            "cover"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-wallbox-exterior-input",
          "title": "交流供电入口",
          "parts": [
            "input"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-wallbox-exterior-output",
          "title": "交流枪线出口",
          "parts": [
            "output"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-wallbox-exterior-dock",
          "title": "机械枪座",
          "parts": [
            "dock"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-wallbox-interior-mount",
          "title": "内部安装板与DIN托轨",
          "parts": [
            "mount"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-wallbox-interior-switch",
          "title": "开关与拨杆外观",
          "parts": [
            "switch"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-wallbox-interior-contactor",
          "title": "接触器与端子遮盖外观",
          "parts": [
            "contactor"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-wallbox-interior-control",
          "title": "控制板与支柱",
          "parts": [
            "control"
          ],
          "note": "按部件讲解，不提供安装操作。"
        }
      ]
    }
  },
  {
    "id": "ac-charge-handle",
    "name": "交流充电枪教学外观",
    "url": "assets/charging-evse/ac-charge-handle.glb",
    "detailUrl": null,
    "parts": [
      {
        "id": "mating",
        "name": "封闭非针脚接合面",
        "match": [
          "AC gun mating"
        ],
        "layer": "exterior",
        "meaning": "封闭非针脚接合面教学外观；不代表厂家规格。"
      },
      {
        "id": "nose",
        "name": "连接头外壳",
        "match": [
          "AC gun nose"
        ],
        "layer": "exterior",
        "meaning": "连接头外壳教学外观；不代表厂家规格。"
      },
      {
        "id": "body",
        "name": "枪体与握柄",
        "match": [
          "AC gun body",
          "AC gun grip"
        ],
        "layer": "exterior",
        "meaning": "枪体与握柄教学外观；不代表厂家规格。"
      },
      {
        "id": "trigger",
        "name": "握柄扳件外观",
        "match": [
          "AC gun trigger"
        ],
        "layer": "exterior",
        "meaning": "握柄扳件外观教学外观；不代表厂家规格。"
      },
      {
        "id": "tail",
        "name": "尾部线缆护套",
        "match": [
          "AC gun cable"
        ],
        "layer": "exterior",
        "meaning": "尾部线缆护套教学外观；不代表厂家规格。"
      }
    ],
    "shellPartIds": [],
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
    "video": {
      "shots": [
        {
          "id": "ac-charge-handle-mating",
          "title": "封闭非针脚接合面",
          "parts": [
            "mating"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-charge-handle-nose",
          "title": "连接头外壳",
          "parts": [
            "nose"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-charge-handle-body",
          "title": "枪体与握柄",
          "parts": [
            "body"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-charge-handle-trigger",
          "title": "握柄扳件外观",
          "parts": [
            "trigger"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "ac-charge-handle-tail",
          "title": "尾部线缆护套",
          "parts": [
            "tail"
          ],
          "note": "按部件讲解，不提供安装操作。"
        }
      ]
    }
  },
  {
    "id": "ev-vehicle",
    "name": "纯电乘用车（充电教学）",
    "summary": "原创跨界两厢车的车身、车窗、轮组及侧面复合AC口。车载充电机和底盘动力电池包位于独立内部资源。",
    "parts": [
      {
        "id": "body",
        "name": "车体与车门附件",
        "match": [
          "Sculpted body",
          "Roof cap",
          "Rocker trim",
          "Side mirror",
          "Mirror stalk",
          "Door handle",
          "Front lower trim",
          "Rear lower trim"
        ],
        "layer": "exterior",
        "meaning": "车体与车门附件，用于教学结构观察，不表示工程规格。"
      },
      {
        "id": "glass",
        "name": "车窗与风挡",
        "match": [
          "Glazing canopy"
        ],
        "layer": "exterior",
        "meaning": "车窗与风挡，用于教学结构观察，不表示工程规格。"
      },
      {
        "id": "lights",
        "name": "前后灯组",
        "match": [
          "Headlamp",
          "Tail lamp"
        ],
        "layer": "exterior",
        "meaning": "前后灯组，用于教学结构观察，不表示工程规格。"
      },
      {
        "id": "wheels",
        "name": "轮胎与轮毂",
        "match": [
          "Tire",
          "Alloy wheel",
          "Wheel hub",
          "Alloy spoke"
        ],
        "layer": "exterior",
        "meaning": "轮胎与轮毂，用于教学结构观察，不表示工程规格。"
      },
      {
        "id": "ac-inlet",
        "name": "交流入口（无针脚教学面）",
        "match": [
          "AC dock surround",
          "AC dock face"
        ],
        "layer": "exterior",
        "meaning": "交流入口（无针脚教学面），用于教学结构观察，不表示工程规格。"
      },
      {
        "id": "flap",
        "name": "可独立隐藏的充电口盖",
        "match": [
          "Charge flap"
        ],
        "layer": "exterior",
        "meaning": "可独立隐藏的充电口盖，用于教学结构观察，不表示工程规格。"
      },
      {
        "id": "chassis",
        "name": "动力部件的底盘承托",
        "match": [
          "Chassis tray",
          "OBC crossmember",
          "OBC support foot"
        ],
        "layer": "interior",
        "meaning": "动力部件的底盘承托，用于教学结构观察，不表示工程规格。"
      },
      {
        "id": "traction",
        "name": "动力电池包与安装轨",
        "match": [
          "Traction pack",
          "Pack mounting rail",
          "Pack fastening pad",
          "Pack cooling rib"
        ],
        "layer": "interior",
        "meaning": "动力电池包与安装轨，用于教学结构观察，不表示工程规格。"
      },
      {
        "id": "obc",
        "name": "车载充电机（OBC）",
        "match": [
          "OBC die-cast body",
          "OBC cooling fin",
          "OBC teaching orange cover"
        ],
        "layer": "interior",
        "meaning": "车载充电机（OBC），用于教学结构观察，不表示工程规格。"
      }
    ],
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
    "video": {
      "shots": [
        {
          "id": "charge-port",
          "title": "从车身找到侧面充电口",
          "parts": [
            "body",
            "ac-inlet",
            "flap"
          ],
          "note": "接枪前隐藏封闭盖"
        },
        {
          "id": "power-path",
          "title": "观察车载充电机和底盘动力电池",
          "parts": [
            "chassis",
            "obc",
            "traction"
          ],
          "note": "独立加载内部，不画真实车载布线"
        }
      ]
    },
    "url": "assets/ev-vehicle/ev-vehicle.glb",
    "detailUrl": "assets/ev-vehicle/ev-vehicle-interior.glb",
    "shellPartIds": [
      "body",
      "glass"
    ]
  },
  {
    "id": "dc-dual-exterior",
    "name": "直流双枪充电柜",
    "url": "assets/charging-dc/dc-dual-exterior.glb",
    "detailUrl": "assets/charging-dc/dc-dual-interior.glb",
    "parts": [
      {
        "id": "shell",
        "name": "柜体与底座",
        "match": [
          "Cabinet base",
          "Cabinet back",
          "Cabinet side",
          "Cabinet top"
        ],
        "layer": "exterior",
        "meaning": "柜体与底座教学外观；不代表厂家规格。"
      },
      {
        "id": "door",
        "name": "可隐藏门与显示散热",
        "match": [
          "Cabinet removable",
          "Display",
          "Door handle",
          "Cooling grille"
        ],
        "layer": "exterior",
        "meaning": "可隐藏门与显示散热教学外观；不代表厂家规格。"
      },
      {
        "id": "dockA",
        "name": "A枪机械座",
        "match": [
          "Dock A"
        ],
        "layer": "exterior",
        "meaning": "A枪机械座教学外观；不代表厂家规格。"
      },
      {
        "id": "dockB",
        "name": "B枪机械座",
        "match": [
          "Dock B"
        ],
        "layer": "exterior",
        "meaning": "B枪机械座教学外观；不代表厂家规格。"
      },
      {
        "id": "outA",
        "name": "A枪直流出线口",
        "match": [
          "DC outlet A"
        ],
        "layer": "exterior",
        "meaning": "A枪直流出线口教学外观；不代表厂家规格。"
      },
      {
        "id": "outB",
        "name": "B枪直流出线口",
        "match": [
          "DC outlet B"
        ],
        "layer": "exterior",
        "meaning": "B枪直流出线口教学外观；不代表厂家规格。"
      },
      {
        "id": "input",
        "name": "交流输入口",
        "match": [
          "AC supply"
        ],
        "layer": "exterior",
        "meaning": "交流输入口教学外观；不代表厂家规格。"
      },
      {
        "id": "frame",
        "name": "内部背板立柱托架",
        "match": [
          "Internal",
          "Power tray",
          "Protection mounting"
        ],
        "layer": "interior",
        "meaning": "内部背板立柱托架教学外观；不代表厂家规格。"
      },
      {
        "id": "power",
        "name": "充电功率模块与风扇外观",
        "match": [
          "Charging power",
          "Power module"
        ],
        "layer": "interior",
        "meaning": "充电功率模块与风扇外观教学外观；不代表厂家规格。"
      },
      {
        "id": "input",
        "name": "输入保护与开关",
        "match": [
          "AC input",
          "Input switch"
        ],
        "layer": "interior",
        "meaning": "输入保护与开关教学外观；不代表厂家规格。"
      },
      {
        "id": "output",
        "name": "双输出开关区",
        "match": [
          "DC output"
        ],
        "layer": "interior",
        "meaning": "双输出开关区教学外观；不代表厂家规格。"
      },
      {
        "id": "control",
        "name": "充电控制板及支柱",
        "match": [
          "Controller standoff",
          "Charger control"
        ],
        "layer": "interior",
        "meaning": "充电控制板及支柱教学外观；不代表厂家规格。"
      }
    ],
    "shellPartIds": [
      "door"
    ],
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
    "video": {
      "shots": [
        {
          "id": "dc-dual-exterior-shell",
          "title": "柜体与底座",
          "parts": [
            "shell"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-dual-exterior-door",
          "title": "可隐藏门与显示散热",
          "parts": [
            "door"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-dual-exterior-dockA",
          "title": "A枪机械座",
          "parts": [
            "dockA"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-dual-exterior-dockB",
          "title": "B枪机械座",
          "parts": [
            "dockB"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-dual-exterior-outA",
          "title": "A枪直流出线口",
          "parts": [
            "outA"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-dual-exterior-outB",
          "title": "B枪直流出线口",
          "parts": [
            "outB"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-dual-exterior-input",
          "title": "交流输入口",
          "parts": [
            "input"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-dual-interior-frame",
          "title": "内部背板立柱托架",
          "parts": [
            "frame"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-dual-interior-power",
          "title": "充电功率模块与风扇外观",
          "parts": [
            "power"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-dual-interior-input",
          "title": "输入保护与开关",
          "parts": [
            "input"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-dual-interior-output",
          "title": "双输出开关区",
          "parts": [
            "output"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-dual-interior-control",
          "title": "充电控制板及支柱",
          "parts": [
            "control"
          ],
          "note": "按部件讲解，不提供安装操作。"
        }
      ]
    }
  },
  {
    "id": "dc-charge-handle",
    "name": "直流充电枪教学外观",
    "url": "assets/charging-dc/dc-charge-handle.glb",
    "detailUrl": null,
    "parts": [
      {
        "id": "face",
        "name": "封闭非针脚接合面",
        "match": [
          "DC gun mating"
        ],
        "layer": "exterior",
        "meaning": "封闭非针脚接合面教学外观；不代表厂家规格。"
      },
      {
        "id": "nose",
        "name": "直流枪鼻壳",
        "match": [
          "DC gun nose"
        ],
        "layer": "exterior",
        "meaning": "直流枪鼻壳教学外观；不代表厂家规格。"
      },
      {
        "id": "body",
        "name": "枪体与握柄",
        "match": [
          "DC gun body",
          "DC gun grip"
        ],
        "layer": "exterior",
        "meaning": "枪体与握柄教学外观；不代表厂家规格。"
      },
      {
        "id": "trigger",
        "name": "扳件外观",
        "match": [
          "DC gun trigger"
        ],
        "layer": "exterior",
        "meaning": "扳件外观教学外观；不代表厂家规格。"
      },
      {
        "id": "guard",
        "name": "侧护边",
        "match": [
          "DC gun side"
        ],
        "layer": "exterior",
        "meaning": "侧护边教学外观；不代表厂家规格。"
      },
      {
        "id": "tail",
        "name": "尾缆护套",
        "match": [
          "DC gun strain"
        ],
        "layer": "exterior",
        "meaning": "尾缆护套教学外观；不代表厂家规格。"
      }
    ],
    "shellPartIds": [],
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
    "video": {
      "shots": [
        {
          "id": "dc-charge-handle-face",
          "title": "封闭非针脚接合面",
          "parts": [
            "face"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-charge-handle-nose",
          "title": "直流枪鼻壳",
          "parts": [
            "nose"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-charge-handle-body",
          "title": "枪体与握柄",
          "parts": [
            "body"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-charge-handle-trigger",
          "title": "扳件外观",
          "parts": [
            "trigger"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-charge-handle-guard",
          "title": "侧护边",
          "parts": [
            "guard"
          ],
          "note": "按部件讲解，不提供安装操作。"
        },
        {
          "id": "dc-charge-handle-tail",
          "title": "尾缆护套",
          "parts": [
            "tail"
          ],
          "note": "按部件讲解，不提供安装操作。"
        }
      ]
    }
  },
  {
    "id": "ev-vehicle-dc",
    "name": "纯电乘用车（直流充电教学版）",
    "summary": "与交流版共基础车身，但不同充电入口，非真实同车型同时双口。独立内部资源用于对比：直流充电不经车载充电机执行 AC/DC 转换。",
    "parts": [
      {
        "id": "body",
        "name": "车体与车门附件",
        "match": [
          "Sculpted body",
          "Roof cap",
          "Rocker trim",
          "Side mirror",
          "Mirror stalk",
          "Door handle",
          "Front lower trim",
          "Rear lower trim"
        ],
        "layer": "exterior",
        "meaning": "车体与车门附件，仅教学组成，不代表规格。"
      },
      {
        "id": "glass",
        "name": "车窗与风挡",
        "match": [
          "Glazing canopy"
        ],
        "layer": "exterior",
        "meaning": "车窗与风挡，仅教学组成，不代表规格。"
      },
      {
        "id": "lights",
        "name": "前后灯组",
        "match": [
          "Headlamp",
          "Tail lamp"
        ],
        "layer": "exterior",
        "meaning": "前后灯组，仅教学组成，不代表规格。"
      },
      {
        "id": "wheels",
        "name": "轮胎与轮毂",
        "match": [
          "Tire",
          "Alloy wheel",
          "Wheel hub",
          "Alloy spoke"
        ],
        "layer": "exterior",
        "meaning": "轮胎与轮毂，仅教学组成，不代表规格。"
      },
      {
        "id": "dc-inlet",
        "name": "直流入口（无针脚教学面）",
        "match": [
          "DC dock surround",
          "DC dock face",
          "DC lower"
        ],
        "layer": "exterior",
        "meaning": "直流入口（无针脚教学面），仅教学组成，不代表规格。"
      },
      {
        "id": "flap",
        "name": "可独立隐藏的充电口盖",
        "match": [
          "DC charge flap"
        ],
        "layer": "exterior",
        "meaning": "可独立隐藏的充电口盖，仅教学组成，不代表规格。"
      },
      {
        "id": "chassis",
        "name": "动力部件的底盘承托",
        "match": [
          "Chassis tray",
          "OBC crossmember",
          "OBC support foot"
        ],
        "layer": "interior",
        "meaning": "动力部件的底盘承托，仅教学组成，不代表规格。"
      },
      {
        "id": "traction",
        "name": "动力电池包与安装轨",
        "match": [
          "Traction pack",
          "Pack mounting rail",
          "Pack fastening pad",
          "Pack cooling rib"
        ],
        "layer": "interior",
        "meaning": "动力电池包与安装轨，仅教学组成，不代表规格。"
      },
      {
        "id": "obc",
        "name": "车载充电机（OBC）",
        "match": [
          "OBC die-cast body",
          "OBC cooling fin",
          "OBC teaching orange cover"
        ],
        "layer": "interior",
        "meaning": "车载充电机（OBC），仅教学组成，不代表规格。"
      }
    ],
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
    "video": {
      "shots": [
        {
          "id": "dc-port",
          "title": "独立变体的直流复合口",
          "parts": [
            "body",
            "dc-inlet",
            "flap"
          ],
          "note": "盖板隐藏后才展示同轴挂接。"
        },
        {
          "id": "dc-path",
          "title": "直流路径不经OBC转换",
          "parts": [
            "chassis",
            "traction",
            "obc"
          ],
          "note": "OBC只作为交流路径对照。"
        }
      ]
    },
    "url": "assets/ev-vehicle-dc/ev-vehicle-dc.glb",
    "detailUrl": "assets/ev-vehicle/ev-vehicle-interior.glb",
    "shellPartIds": [
      "body",
      "glass"
    ]
  }
];
export const chargingSources=[
  {
    "id": "doe-afdc-vehicle",
    "title": "DOE AFDC How Do All-Electric Cars Work?",
    "url": "https://afdc.energy.gov/vehicles/how-do-all-electric-cars-work.html",
    "checkedAt": "2026-11-18",
    "scope": "OBC将充电口交流转换为直流。"
  },
  {
    "id": "doe-nrel-handbook",
    "title": "DOE/NREL Plug-In Electric Vehicle Handbook",
    "url": "https://afdc.energy.gov/files/u/publication/51228.pdf",
    "checkedAt": "2026-11-18",
    "scope": "AC EVSE与车载转换一般分工，不据此复制海外针脚或标准。"
  },
  {
    "id": "afdc-bev",
    "title": "DOE Alternative Fuels Data Center: How Do All-Electric Cars Work?",
    "url": "https://afdc.energy.gov/vehicles/how-do-all-electric-cars-work.html",
    "scope": "支持充电口、OBC、动力电池包的一般职责，不支持模型布置或规格。"
  },
  {
    "id": "afdc-dc-route",
    "title": "Florida Department of Transportation: Florida Electric Vehicle Roadmap, hosted by DOE AFDC",
    "url": "https://afdc.energy.gov/files/u/publication/EV_ROADMAP_REPORT_2020.pdf",
    "scope": "仅支持DC快速充电一般能量路径，不用于端口形状或额定参数。"
  }
];
