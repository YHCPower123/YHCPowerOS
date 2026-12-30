"""Versioned data capabilities; descriptors deliberately contain no catalog values."""

from __future__ import annotations


CAPABILITIES = (
    {
        "capabilityId": "REALTIME_TARIFF", "name": "现货实时电价", "capabilityType": "PLATFORM_CATALOG",
        "description": "按明确地区、节点及业务月查询逐时参考电价与同源月摘要。",
        "version": "1.0.0", "contractVersion": "1.0.0", "status": "AVAILABLE",
        "provider": "YHCPowerOS Platform Catalog", "inputContract": "SPOT_PRICE_V1_MONTH",
        "outputContract": "SPOT_PRICE_V1_SELECTION", "dataRequirement": "realtime-tariffs",
        "runtimeTargets": ["PLATFORM_API"], "plannedRuntimeTargets": ["DESKTOP_LOCAL"],
        "compatibleDataContractVersions": ["4.0.0"],
    },
    {
        "capabilityId": "GEO", "name": "行政区与实际电价区域", "capabilityType": "PLATFORM_CATALOG",
        "description": "维护行政区域与实际电价区域的对应关系，按明确位置查询适用数据。",
        "version": "1.0.0", "contractVersion": "1.0.0", "status": "AVAILABLE",
        "provider": "YHCPowerOS Platform Catalog", "inputContract": "GEO_V2_RESOLVE",
        "outputContract": "GEO_V2_RESOLUTION", "dataRequirement": "geo-grid",
        "runtimeTargets": ["PLATFORM_API"],
        "plannedRuntimeTargets": ["DESKTOP_LOCAL", "MINI_APP_CACHE"],
        "compatibleDataContractVersions": ["1.0.0", "2.0.0", "3.0.0"],
    },
    {
        "capabilityId": "TOU", "name": "普通日分时时段", "capabilityType": "PLATFORM_CATALOG",
        "description": "维护各地区分时时段及周末、节假日等适用安排。",
        "version": "1.0.0", "contractVersion": "1.0.0", "status": "AVAILABLE",
        "provider": "YHCPowerOS Platform Catalog", "inputContract": "TOU_V2_EFFECTIVE",
        "outputContract": "TOU_V2_MONTH_SELECTION", "dataRequirement": "tou-plans",
        "runtimeTargets": ["PLATFORM_API"],
        "plannedRuntimeTargets": ["DESKTOP_LOCAL", "MINI_APP_CACHE"],
        "compatibleDataContractVersions": ["1.0.0", "2.0.0", "3.0.0"],
    },
    {
        "capabilityId": "PROXY_TARIFF", "name": "代理购电价", "capabilityType": "PLATFORM_CATALOG",
        "description": "按地区、账期和用电条件查询与维护代理购电价。",
        "version": "1.0.0", "contractVersion": "1.0.0", "status": "AVAILABLE",
        "provider": "YHCPowerOS Platform Catalog", "inputContract": "PROXY_TARIFF_V2_EFFECTIVE",
        "outputContract": "PROXY_TARIFF_V2_SELECTION", "dataRequirement": "proxy-tariffs",
        "runtimeTargets": ["PLATFORM_API"],
        "plannedRuntimeTargets": ["DESKTOP_LOCAL", "MINI_APP_CACHE"],
        "compatibleDataContractVersions": ["1.0.0", "2.0.0", "3.0.0"],
    },
)
