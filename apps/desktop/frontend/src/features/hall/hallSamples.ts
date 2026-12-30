import type {Listing,Party} from './hallRules'
/** Everything here is invented for the demonstration. No name, figure or term belongs to a real company. */
export const parties:readonly Party[]=[
 {id:'i1',name:'示例绿色基金管理',role:'INVESTOR',provinces:[],kinds:['PV','STORAGE','CHARGING'],min:500,max:20000,about:'投资工商业光伏和储能，可以和业主合资。',done:'示例项目 18 个，共 64 兆瓦',terms:'单个项目 300 万到 5000 万元，持有 10 年以上'},
 {id:'i2',name:'示例能源开发',role:'INVESTOR',provinces:['浙江省','江苏省','安徽省'],kinds:['PV','STORAGE','CHARGING'],min:300,max:10000,about:'做开发也做投资，希望同时参与建设管理。',done:'示例项目 31 个，共 45 兆瓦',terms:'愿意小比例参股'},
 {id:'i3',name:'示例电力投资',role:'INVESTOR',provinces:[],kinds:['PV','WIND','STORAGE'],min:50000,max:500000,about:'只看大型地面电站和独立储能。',done:'示例项目 6 个，共 720 兆瓦',terms:'要求已经备案，接入方案已批复'},
 {id:'b1',name:'示例电力工程',role:'BUILDER',provinces:['浙江省','上海市','江苏省'],kinds:['PV','STORAGE','CHARGING'],min:200,max:20000,about:'工商业屋顶光伏、储能和充电桩总承包。',done:'示例业绩 52 个，共 88 兆瓦',terms:'工期 60 到 90 天，质保 2 年'},
 {id:'b2',name:'示例新能源建设',role:'BUILDER',provinces:[],kinds:['PV','WIND','STORAGE'],min:20000,max:500000,about:'集中式光伏和风电工程。',done:'示例业绩 9 个，共 1100 兆瓦',terms:'有高压送出工程经验'},
 {id:'b3',name:'示例屋面与电气安装',role:'BUILDER',provinces:['浙江省'],kinds:['PV','CHARGING'],min:50,max:3000,about:'本地施工队，可以同时做屋面加固。',done:'示例业绩 40 个，共 21 兆瓦',terms:'只做安装，设备由业主采购'},
 {id:'o1',name:'示例智慧运维',role:'OPERATOR',provinces:['浙江省','江苏省','安徽省'],kinds:['PV','STORAGE','CHARGING'],min:100,max:50000,about:'远程值守加现场检修，4 小时内到场。',done:'示例托管 126 个电站，共 210 兆瓦',terms:'按装机容量收费，每年可以重新选择'},
 {id:'o2',name:'示例电站管家',role:'OPERATOR',provinces:[],kinds:['PV','WIND','STORAGE'],min:20000,max:500000,about:'大型电站全托管，人员驻场。',done:'示例托管 14 个电站，共 1300 兆瓦',terms:'按发电量收费'},
 {id:'v1',name:'示例虚拟电厂运营',role:'VPP',provinces:['浙江省','江苏省','上海市'],kinds:['STORAGE','CHARGING','PV'],min:200,max:50000,about:'把储能和充电桩聚合起来参加需求响应。',done:'示例聚合 95 个用户，共 130 兆瓦',terms:'收益的 80% 归项目，20% 归运营方'},
 {id:'v2',name:'示例负荷聚合',role:'VPP',provinces:['广东省','浙江省'],kinds:['STORAGE','CHARGING'],min:500,max:100000,about:'以储能电站为主。',done:'示例聚合 28 个用户，共 160 兆瓦',terms:'收益的 75% 归项目'},
]
export const partyOf=(id:string)=>parties.find(p=>p.id===id)
export const vppShare:Readonly<Record<string,number>>={v1:.8,v2:.75}

const need=(id:string,name:string,province:string,city:string,kinds:Listing['kinds'],[kw,kwh,chargerKw]:readonly [number,number,number],invest:number,stage:Listing['stage'],needs:Listing['needs'],about:string,owner:string,detail:Listing['detail']):Listing=>({id,name,province,city,kinds,kw,kwh,chargerKw,invest,stage,needs,about,owner,detail})
export const listings:readonly Listing[]=[
 need('p1','示例食品厂屋顶光伏','江苏省','苏州市',['PV'],[2600,0,0],728,'PLAN',['INVESTOR'],'三栋厂房屋顶，白天用电稳定，自发自用约八成。','示例食品有限公司',[['屋顶可用面积','26,000 平方米'],['一年用电','620 万 kWh'],['资料','电费单 12 个月、屋面图纸、荷载说明']]),
 need('p2','示例物流园光储充','浙江省','杭州市',['PV','STORAGE','CHARGING'],[3800,4000,960],1590,'PLAN',['INVESTOR','BUILDER'],'仓库屋顶加货车充电，储能给充电高峰供电。','示例物流园管理有限公司',[['屋顶可用面积','41,000 平方米'],['充电车位','24 个'],['资料','车流统计、变压器容量说明']]),
 need('p3','示例丘陵地面光伏','安徽省','滁州市',['PV'],[100000,0,0],31000,'PLAN',['INVESTOR','BUILDER'],'土地已经签意向，接入方案正在做。','示例滁州新能源开发有限公司',[['用地','约 1,900 亩'],['送出','110 kV，约 9 公里'],['资料','备案文件、测光数据']]),
 need('p4','示例电网侧独立储能','山东省','济宁市',['STORAGE'],[0,200000,0],17000,'PLAN',['INVESTOR'],'100 兆瓦 / 200 兆瓦时，靠近 220 kV 变电站。','示例济宁储能有限公司',[['占地','约 45 亩'],['送出','220 kV，约 2 公里'],['资料','备案文件、接入批复']]),
 need('p5','示例机加工厂储能','广东省','佛山市',['STORAGE'],[0,3000,0],285,'BUILD',['BUILDER'],'投资已经落实，找有消防验收经验的施工单位。','示例机加工有限公司',[['变压器','2 × 1,600 kVA'],['计划并网','三个月内'],['资料','配电房图纸、设备技术协议']]),
 need('p6','示例医院停车场充电站','上海市','浦东新区',['CHARGING','PV'],[420,0,1200],390,'BUILD',['BUILDER'],'停车棚光伏加快充，施工不能影响就诊车辆。','示例停车管理有限公司',[['车位','60 个'],['施工时间','夜间和周末'],['资料','停车场平面图']]),
 need('p7','示例纺织园光伏','江苏省','南通市',['PV'],[5900,0,0],0,'RUN',['OPERATOR','VPP'],'已经运行两年，现在的运维合同快到期。','示例纺织园能源有限公司',[['并网时间','2024 年 11 月'],['去年发电','612 万 kWh'],['资料','近 12 个月发电量、报警记录']]),
 need('p8','示例商场光储充','浙江省','宁波市',['PV','STORAGE','CHARGING'],[860,2000,720],0,'RUN',['VPP'],'储能白天有余量，希望参加需求响应。','示例商业管理有限公司',[['储能余量','工作日 14 点以后约 60%'],['充电桩','12 台，可以错峰'],['资料','储能运行曲线']]),
 need('p9','示例草原风电','内蒙古自治区','乌兰察布市',['WIND'],[150000,0,0],75000,'PLAN',['INVESTOR'],'测风满一年，指标已经取得。','示例乌兰察布风电有限公司',[['机位','24 个'],['测风','一年完整数据'],['资料','指标文件、测风报告']]),
]
