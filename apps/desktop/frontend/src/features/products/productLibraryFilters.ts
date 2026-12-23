import {productCategories,type ProductCategory} from '../../application/productCatalog';

// UI-only navigation and labels. The persisted category remains one of the eight
// canonical categories; cable/tray are existing exact subcategory conditions.
export const productLibrarySections:Array<{key:string;label:string;category:ProductCategory;subcategory?:string}>=[
 ...productCategories.map(([category,label])=>({key:category,label,category})),
 {key:'CABLE',label:'线缆',category:'MATERIAL',subcategory:'CABLE'},
 {key:'TRAY',label:'桥架',category:'MATERIAL',subcategory:'TRAY'},
];
export const productSubcategoryLabels:Partial<Record<ProductCategory,Record<string,string>>>={
 PV_MODULE:{MODULE:'光伏组件'},PV_INVERTER:{INVERTER:'光伏逆变器'},WIND:{TURBINE:'风机'},
 STORAGE:{SYSTEM:'储能系统'},CHARGING:{CHARGER:'充电设备'},DIESEL:{GENERATOR:'发电机组'},
 TRANSFORMER:{BOX:'箱变'},
 MATERIAL:{CABLE:'线缆',TRAY:'桥架',OTHER:'其他物料',SECONDARY_CABINET:'二次柜',
 PRIMARY_CABINET:'一次柜',PREFABRICATED_CABIN:'预制舱',RAIL:'导轨',ACCESSORY:'配件',COMBINER:'汇流箱'},
};
