"""Classified preset selection; no model execution or implicit defaults."""
from uuid import UUID
import re

from .models import SimulationPresetError, normalize_configuration, publication_missing_fields, verify_baseline_references, verify_publication_policy


def scope(country, category, key=None):
    if (type(country) is not str or re.fullmatch('[A-Z]{2}',country) is None
            or category not in ('CABLE_LOSS_PROFILE','PV_FORMAL_DEFAULTS','COUPLED_SIMULATION_PROFILE')
            or (key is not None and (type(key) is not str or not key.strip() or len(key)>160))):
        raise SimulationPresetError('SIMULATION_PRESET_INPUT_INVALID',422)


def revision_and_actor(revision, actor):
    if type(revision) is not int or not 0<=revision<=9007199254740991:
        raise SimulationPresetError('SIMULATION_PRESET_INPUT_INVALID',422)
    try:
        if type(actor) is not str or str(UUID(actor))!=actor:
            raise ValueError('identity')
    except (ValueError,TypeError,AttributeError):
        raise SimulationPresetError('SIMULATION_PRESET_INPUT_INVALID',422) from None


class SimulationPresetsService:
    def __init__(self,repository):
        self.repository=repository

    async def state(self,country,category,key):
        scope(country,category,key)
        return await self.repository.state(country,category,key)

    async def list(self,country,category,limit=50,offset=0):
        scope(country,category)
        if type(limit) is not int or not 1<=limit<=200 or type(offset) is not int or not 0<=offset<=10000:
            raise SimulationPresetError('SIMULATION_PRESET_INPUT_INVALID',422)
        rows=await self.repository.states(country,category)
        rows=sorted((row for row in rows if not row.get('removedAt')),key=lambda row:row['presetKey'])
        return dict(countryCode=country,category=category,total=len(rows),items=rows[offset:offset+limit])

    async def save(self,country,category,key,expected,configuration,actor):
        scope(country,category,key)
        revision_and_actor(expected,actor)
        if (type(configuration) is not dict or configuration.get('countryCode')!=country
                or configuration.get('category')!=category or configuration.get('presetKey')!=key):
            raise SimulationPresetError('SIMULATION_PRESET_SCOPE_MISMATCH',422)
        normalized=normalize_configuration(configuration)
        return await self.repository.write('save',country,category,key,expected,normalized,actor)

    async def publish(self,country,category,key,expected,actor):
        scope(country,category,key)
        revision_and_actor(expected,actor)
        state=await self.repository.state(country,category,key)
        if state['revision']!=expected:
            raise SimulationPresetError('SIMULATION_PRESET_REVISION_CONFLICT')
        if state['draft'] is None:
            raise SimulationPresetError('SIMULATION_PRESET_DRAFT_MISSING',422)
        missing=publication_missing_fields(state['draft']['configuration'])
        if missing:
            raise SimulationPresetError('SIMULATION_PRESET_INCOMPLETE',422,missing)
        configuration=state['draft']['configuration']
        verify_publication_policy(configuration)
        if category=='PV_FORMAL_DEFAULTS':
            records={}
            for segment in configuration['parameters']['includedCableSegments']:
                release=configuration['parameters']['baseline'+('Dc' if segment=='DC' else 'Ac')+'ProfileReleaseId']
                try:records[release]=await self.repository.history(country,'CABLE_LOSS_PROFILE',release)
                except SimulationPresetError as error:
                    if error.code!='SIMULATION_PRESET_RELEASE_NOT_FOUND':raise
                    raise SimulationPresetError('SIMULATION_PRESET_BASELINE_REFERENCE_INVALID',422) from None
            verify_baseline_references(configuration,records)
        # Repository must compare the same revision atomically with publication.
        return await self.repository.write('publish',country,category,key,expected,None,actor)

    async def stop(self,country,category,key,expected,actor):
        scope(country,category,key)
        revision_and_actor(expected,actor)
        return await self.repository.write('stop',country,category,key,expected,None,actor)

    async def history(self,country,category,release):
        scope(country,category)
        try:
            if type(release) is not str or str(UUID(release))!=release:
                raise ValueError('identity')
        except (ValueError,TypeError,AttributeError):
            raise SimulationPresetError('SIMULATION_PRESET_INPUT_INVALID',422) from None
        return await self.repository.history(country,category,release)

    async def current(self,country,category,project_type):
        scope(country,category)
        if project_type not in ('RESIDENTIAL','COMMERCIAL_INDUSTRIAL','UTILITY_SCALE'):
            raise SimulationPresetError('SIMULATION_PRESET_INPUT_INVALID',422)
        states=await self.repository.states(country,category)
        revision=sum(state['revision'] for state in states)
        if not 0<=revision<=9007199254740991:
            raise SimulationPresetError('SIMULATION_PRESET_STORAGE_UNAVAILABLE',503)
        applicable=[state for state in states if not state.get('removedAt') and state['current'] is not None
            and project_type in state['current']['configuration']['projectTypes']]
        current=[row['current'] for row in applicable if row['status']=='PUBLISHED'
            and row['current']['status']=='PUBLISHED']
        status='PUBLISHED' if current else 'STOPPED' if any(row['status']=='STOPPED' for row in applicable) else 'MISSING'
        return dict(countryCode=country,category=category,projectType=project_type,revision=revision,status=status,items=current)
