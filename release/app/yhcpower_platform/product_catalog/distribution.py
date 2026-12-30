"""Published consumer projection; stopped/deleted products remove only platform caches."""
def consumer_record(record):
    return {key:value for key,value in record.items() if key not in ('updatedBy','ownerUserId')}

def product_changes(batch):
    items=[]
    for row in batch['items']:
        current=row.get('current')
        published=current is not None and current['status']=='PUBLISHED' and row['action']!='DELETE'
        items.append({**row,'action':'UPSERT' if published else 'DELETE','current':consumer_record(current) if published else None})
    return {**batch,'items':items}

def scene_changes(batch):
    return {**batch,'items':[{**row,'current':consumer_record(row['current']) if row['current'] is not None and row['current']['status']=='PUBLISHED' else None} for row in batch['items']]}

def configuration_changes(batch):
    # Configuration metadata has its own typed shape; never drop full source/identity fields.
    # Audit metadata stays internal to the client, not in the ordinary user-facing UI.
    return {**batch,'items':[{**row,'current':row['current'] if row['current'] is not None and row['current']['status']=='PUBLISHED' else None} for row in batch['items']]}
