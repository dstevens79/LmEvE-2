<?php
declare(strict_types=1);

// The caller supplies already-authorized rows, never arbitrary IDs from a browser.
// A private structure must never be written to the public universe name cache.
function location_labels(mysqli $db,int $corp,array &$rows,string $key='location_id',string $label='location_name'): void {
    $ids=[];
    foreach ($rows as $r) {
        $id=(int)($r[$key]??0);
        if ($id>0) $ids[$id]=$id;
    }
    $names=[];
    foreach (array_chunk($ids,500) as $batch) {
        $list=implode(',',$batch);
        $queries=[
            "SELECT location_id id,location_name name FROM corporation_location_names WHERE corporation_id=$corp AND location_id IN ($list)",
            "SELECT structure_id id,name FROM structures WHERE corporation_id=$corp AND structure_id IN ($list)",
            "SELECT stationID id,stationName name FROM EveStaticData.staStations WHERE stationID IN ($list)"
        ];
        foreach ($queries as $query) {
            try {
                $result=$db->query($query);
                if ($result) foreach ($result as $r) {
                    $name=trim($r['name']??'');
                    if ($name!=='') $names[$r['id']]=$name;
                }
            } catch (Throwable $e) { error_log('LMeve location source unavailable'); }
        }
    }
    foreach ($rows as &$row) {
        $id=(int)($row[$key]??0);
        if (isset($names[$id])) $row[$label]=$names[$id];
    }
    unset($row);
}

// Visit only real root locations. Ship, office and container item IDs can
// occupy the same numeric range as Upwell structures.
function personal_structure_names(array &$rows,callable $fetch,array $previous=[]): void {
    $items=array_fill_keys(array_column($rows,'item_id'),true);
    $names=[];$checked=[];$pending=[];
    foreach ($previous as $r) {
        if (!empty($r['structure_checked'])) $checked[$r['location_id']]=(int)$r['structure_checked'];
        if (!empty($r['structure_name'])) $names[$r['location_id']]=$r['structure_name'];
    }
    foreach ($rows as $r) {
        $id=(int)($r['location_id']??0);
        if ($id>=1000000000000 && $id<=9999999999999 && !isset($items[$id]) &&
            ($r['location_type']??'')==='item') $pending[$id]=$checked[$id]??0;
    }
    asort($pending);
    $deadline=microtime(true)+8;
    foreach (array_slice(array_keys($pending),0,10) as $id) {
        if (microtime(true)>=$deadline || $pending[$id]>time()-86400) break;
        [$data,$err]=$fetch($id);
        if (!$err || in_array((int)$err['status'],[403,404],true)) $checked[$id]=time();
        if ($err) {
            if (in_array((int)$err['status'],[403,404],true)) { unset($names[$id]); continue; }
            break;
        }
        if (trim($data['name']??'')!=='') $names[$id]=trim($data['name']);
    }
    foreach ($rows as &$row) {
        $id=$row['location_id']??0;
        if (isset($pending[$id],$checked[$id])) $row['structure_checked']=$checked[$id];
        if (isset($pending[$id],$names[$id])) $row['structure_name']=$names[$id];
    }
    unset($row);
}
