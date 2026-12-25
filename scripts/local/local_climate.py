"""本机总后台的气候数据：补齐缺失的小时。python local_climate.py <first-release 目录>

由 web-preview-api.py 在后台启动，第一次约几分钟，期间网页照常使用；补齐过就不再改动。
交接资料里的逐时文件不改，补齐后的新文件放在本机工作目录的 climate-annual。
"""
import asyncio
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'services/platform-api/src'))
from yhcpower_platform.catalog_runtime.repository import PostgresCatalogRepository  # noqa: E402
from yhcpower_platform.weather_resource.artifacts import WeatherArtifactStore  # noqa: E402
from yhcpower_platform.weather_resource.gap_fill import run  # noqa: E402
from yhcpower_platform.weather_resource.repository import PostgresWeatherRepository  # noqa: E402


class LocalClimate(WeatherArtifactStore):
    """Files made on this computer first, then the files of the handover."""

    def __init__(self, folder):
        super().__init__(Path(os.environ['YHCPOWER_VERSION_MANIFEST']).absolute().parent / 'climate-annual')
        self.handover = WeatherArtifactStore(Path(folder) / 'weather/annual')

    def _holds(self, digest):
        return (self.root / f'{digest}.json.gz').is_file()

    def byte_length(self, digest):
        return super().byte_length(digest) if self._holds(digest) else self.handover.byte_length(digest)

    def read_bytes(self, digest):
        return super().read_bytes(digest) if self._holds(digest) else self.handover.read_bytes(digest)


def main():
    from dev_catalog import local_database
    url = os.environ.pop('YHC_PREVIEW_OWNER_DATABASE_URL')
    if not local_database(url):
        raise SystemExit('只能用于本机开发库')
    climate = LocalClimate(sys.argv[1])
    changed = asyncio.run(run(PostgresWeatherRepository(url), PostgresCatalogRepository(url), climate, climate))
    print(f'已补齐气候数据缺失的小时，更新 {changed} 个地区' if changed else '气候数据没有需要补的小时', flush=True)


if __name__ == '__main__':
    main()
