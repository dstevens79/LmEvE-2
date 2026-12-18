<?php
declare(strict_types=1);
function kill_items(array $items,array &$counts): void {
    foreach ($items as $item) {
        $id=(int)($item['item_type_id']??0);
        if ($id>0) $counts[$id]=($counts[$id]??0)+(int)($item['quantity_destroyed']??0)+(int)($item['quantity_dropped']??0);
        if (!empty($item['items'])) kill_items($item['items'],$counts);
    }
}
function kill_feed_import(mysqli $db,int $corp,array $refs,callable $detail,callable $resolve): array {
    $seen=[];
    foreach ($db->query("SELECT killmail_id FROM corp_kill_feed WHERE corporation_id=$corp") as $row) $seen[$row['killmail_id']]=true;
    $started=time(); $contents=[]; $types=[];
    $records=[]; $ids=[]; $failed=0;
    foreach ($refs as $ref) {
        $id=(int)($ref['killmail_id']??0);
        if (!$id || isset($seen[$id])) continue;
        if ($records && time()-$started>75) break; // Continue backfill on the next scheduled pass.
        $hash=$ref['killmail_hash']??'';
        if (!preg_match('/^[0-9a-f]{40}$/iD',$hash)) { $failed++; continue; }
        [$data,$error]=$detail($id,$hash);
        if ($error || (int)($data['killmail_id']??0)!==$id || empty($data['victim']['ship_type_id']) || empty($data['killmail_time'])) {
            $failed++;
            if ($failed>=3) break;
            continue;
        }
        $victim=$data['victim'];
        $counts=[(int)$victim['ship_type_id']=>1];
        kill_items($victim['items']??[],$counts);
        $contents[$id]=$counts;
        $types+=$counts;
        $attackers=$data['attackers']??[];
        $final=[];
        foreach ($attackers as $a) if (!empty($a['final_blow'])) $final=$a;
        $vid=$victim['character_id']??null;
        $fid=$final['character_id']??null;
        if ($vid) $ids[$vid]=$vid;
        if ($fid) $ids[$fid]=$fid;
        $records[]=[$id,$hash,sync_core_datetime($data['killmail_time']),$data['solar_system_id'],$vid,
            $victim['corporation_id']??null,$victim['alliance_id']??null,$victim['ship_type_id'],$victim['damage_taken']??0,
            $fid,count($attackers),null];
        $seen[$id]=true;
    }
    if (!$records && !$failed) return ['inserted'=>0,'updated'=>0,'failed'=>0];
    $prices=[];
    if ($types) {
        $typeList=implode(',',array_keys($types));
        $result=$db->query("SELECT type_id,COALESCE(average_price,adjusted_price) price FROM market_prices WHERE type_id IN ($typeList)");
        if ($result) foreach ($result as $p) $prices[$p['type_id']]=$p['price'];
    }
    $names=$ids?$resolve(array_values($ids)):[];
    $save=$db->prepare("INSERT INTO killmails(killmail_id,killmail_hash,killmail_time,solar_system_id,victim_character_id,
        victim_corporation_id,victim_alliance_id,victim_ship_type_id,victim_damage_taken,final_blow_character_id,attacker_count,total_value)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE killmail_hash=VALUES(killmail_hash)");
    $link=$db->prepare("INSERT INTO corp_kill_feed(corporation_id,killmail_id,victim_name,final_name) VALUES(?,?,?,?)
        ON DUPLICATE KEY UPDATE victim_name=VALUES(victim_name),final_name=VALUES(final_name)");
    if (!$save || !$link || !$db->begin_transaction()) throw new RuntimeException('Killmail storage unavailable');
    try {
        foreach ($records as $r) {
            $value=0;
            foreach ($contents[$r[0]] as $type=>$qty) $value+=($prices[$type]??0)*$qty;
            $r[11]=$value>0?$value:null;
            $save->bind_param('issiiiiiiiid',...$r);
            $v=$names[$r[4]]??null;
            $a=$names[$r[9]]??null;
            $link->bind_param('iiss',$corp,$r[0],$v,$a);
            if (!$save->execute() || !$link->execute()) throw new RuntimeException('Killmail save failed');
        }
        if (!$db->commit()) throw new RuntimeException('Killmail commit failed');
    } catch (Throwable $e) { $db->rollback(); throw $e; }
    if ($failed) throw new RuntimeException('Incomplete EVE killmail details. Saved reports will be skipped on retry.');
    return ['inserted'=>count($records),'updated'=>0,'failed'=>0];
}
