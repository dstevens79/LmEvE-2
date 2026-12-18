<?php
declare(strict_types=1);
require_once __DIR__.'/report-month.php';
const BUYBACK_HUBS=['Jita'=>[10000002,60003760],'Amarr'=>[10000043,60008494],
    'Dodixie'=>[10000032,60011866],'Rens'=>[10000030,60004588],'Hek'=>[10000042,60005686]];
function buyback_execute(mysqli $db,string $sql,string $types,...$args): mysqli_stmt {
    $stmt=$db->prepare($sql);
    if (!$stmt || !$stmt->bind_param($types,...$args) || !$stmt->execute()) throw new RuntimeException('Buyback query failed');
    return $stmt;
}
function buyback_lines(string $text): array {
    $lines=[];
    foreach (preg_split('/\r?\n/',trim($text)) as $n=>$line) {
        if (trim($line)==='') continue;
        $cells=explode("\t",trim($line));
        if (count($cells)>1) [$name,$qty]=$cells;
        elseif (preg_match('/^(.+?)\s+([0-9,]+)$/',trim($line),$m)) [, $name,$qty]=$m;
        else throw new InvalidArgumentException('Expected item and quantity on line '.($n+1));
        $name=trim($name);
        if ($name==='' || strlen($name)>255 || !preg_match('/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/D',trim($qty)))
            throw new InvalidArgumentException('Invalid item or quantity on line '.($n+1));
        $qty=(int)str_replace(',','',$qty);
        if ($qty<1 || $qty>1000000000 || count($lines)>=300) throw new InvalidArgumentException('Use 1–1,000,000,000 units and at most 300 lines.');
        $lines[]=[$name,$qty];
    }
    if (!$lines) throw new InvalidArgumentException('Paste items before calculating.');
    return $lines;
}
function buyback_quote(mysqli $db,int $corp,array $settings,string $text): array {
    $items=[]; $total=0; $value=0; $missing=[];
    $source=$settings['source']; $hub=$settings['hub'];
    foreach (buyback_lines($text) as [$name,$qty]) {
        $rows=buyback_execute($db,"SELECT t.typeID,t.typeName,m.average_price,m.last_updated,
          b.excluded,b.manual_price,b.percent_rate,p.price,p.captured FROM EveStaticData.invTypes t
          LEFT JOIN market_prices m ON m.type_id=t.typeID
          LEFT JOIN buyback_items b ON b.type_id=t.typeID AND b.corporation_id=?
          LEFT JOIN buyback_prices p ON p.type_id=t.typeID AND p.hub=? AND p.side=?
          WHERE t.published=1 AND t.typeName=? LIMIT 2",'isss',$corp,$hub,$source,$name)->get_result()->fetch_all(MYSQLI_ASSOC);
        if(count($rows)!==1) throw new InvalidArgumentException("Unknown or ambiguous SDE item: $name");
        $r=$rows[0]; $excluded=(bool)$r['excluded'];
        $manual=$r['manual_price']!==null;
        $price=(float)($r['manual_price']??($source==='average'?$r['average_price']:$r['price']));
        $captured=$manual?null:($source==='average'?$r['last_updated']:$r['captured']);
        $rate=(float)($r['percent_rate']??$settings['percent_rate']);
        if (!$excluded && $price<=0) $missing[]=$r['typeName'];
        $amount=$excluded?0:round($qty*$price*$rate);
        $total+=$amount; $value+=round($qty*$price*100);
        if($total>9007199254740991 || $value>9007199254740991) throw new InvalidArgumentException('Split this order into smaller contracts.');
        $items[]=['name'=>$r['typeName'],'id'=>(int)$r['typeID'],'qty'=>$qty,'price'=>$price,'rate'=>$rate,
            'excluded'=>$excluded,'source'=>$manual?'Manual':($source==='average'?'EVE average':"$hub $source"),
            'captured'=>$captured,'amount'=>(int)$amount];
    }
    return ['items'=>$items,'missing'=>$missing,'value'=>(int)$value,'total'=>(int)$total,'recipient'=>$settings['recipient']];
}
function buyback_market_url(int $region,string $side,int $type): string {
    return SYNC_CORE_ESI_BASE."/markets/$region/orders/?order_type=$side&type_id=$type";
}
function buyback_refresh(mysqli $db,int $id,array $settings): void {
    require_once __DIR__.'/../lmeve/esi/sync-core.php';
    $side=$settings['source'];$hub=$settings['hub'];
    if (!in_array($side,['buy','sell'],true)) api_fail(400,'Use the Pricing sync for EVE averages.');
    [$region,$station]=BUYBACK_HUBS[$hub];
    [$orders,$error]=sync_core_get_all(buyback_market_url($region,$side,$id),'');
    if ($error) api_fail(503,'Could not refresh this hub. Saved price unchanged.');
    $prices=[];
    foreach($orders as $order) if ((int)$order['location_id']===$station && $order['price']>0) $prices[]=$order['price'];
    if (!$prices) api_fail(409,'No matching orders at this hub. Saved price unchanged.');
    $price=$side==='sell'?min($prices):max($prices);
    buyback_execute($db,'INSERT INTO buyback_prices VALUES(?,?,?,?,UTC_TIMESTAMP())
        ON DUPLICATE KEY UPDATE price=VALUES(price),captured=VALUES(captured)','issd',$id,$hub,$side,$price);
}
