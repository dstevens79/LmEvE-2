<?php
declare(strict_types=1);

// The transaction endpoint uses an inclusive from_id cursor. Journal pages
// use ordinary ESI pagination. IDs can repeat across successive imports.
function finance_trades(callable $fetch, string $url): array {
    $seen = [];
    $cursor = 0;
    for ($page = 0; $page < 100; $page++) {
        [$rows,$error] = $fetch($url . ($cursor ? '&from_id='.$cursor : ''), 50);
        if ($error) throw new RuntimeException('Market transactions: '.$error['message']);
        if (!$rows) return $seen;
        foreach ($rows as $row) {
            $id = (int)($row['transaction_id'] ?? 0);
            if (!$id || empty($row['date'])) throw new RuntimeException('Invalid market transaction');
            $seen[$id] = $row;
        }
        $next = (int)end($rows)['transaction_id'];
        if ($cursor && $next === $cursor && count($rows) === 1) return $seen;
        if ($cursor && $next >= $cursor) throw new RuntimeException('Wallet cursor did not advance');
        $cursor = $next;
    }
    throw new RuntimeException('Wallet transaction limit reached before completion');
}

function finance_sync_wallets(mysqli $db, int $corp, callable $fetch, array $names): array {
    $base = SYNC_CORE_ESI_BASE . '/corporations/' . $corp . '/wallets';
    [$balances,$error] = $fetch($base . SYNC_CORE_DS, 1);
    if ($error) throw new RuntimeException($error['message']);
    $records = ['wallet_divisions'=>[], 'wallet_journal'=>[], 'wallet_transactions'=>[]];
    foreach ($balances as $balance) {
        $n = (int)$balance['division'];
        if ($n < 1 || $n > 7 || !is_numeric($balance['balance'] ?? null)) throw new RuntimeException('Invalid division');
        $records['wallet_divisions'][$n] = [
            'corporation_id'=>$corp, 'division_id'=>$n, 'division_name'=>$names[$n] ?? null,
            'balance'=>$balance['balance'],
        ];
    }
    if (count($records['wallet_divisions']) !== 7) throw new RuntimeException('Incomplete wallet balances');
    foreach (range(1,7) as $n) {
        $url = $base . '/' . $n . '/';
        [$journal,$error] = $fetch($url . 'journal/' . SYNC_CORE_DS, 100);
        if ($error) throw new RuntimeException("Wallet $n journal: ".$error['message']);
        foreach ($journal as $r) {
            if (empty($r['id']) || empty($r['date']) || empty($r['ref_type'])) throw new RuntimeException('Invalid wallet entry');
            $records['wallet_journal'][] = [
                'corporation_id'=>$corp,'division'=>$n,'ref_id'=>$r['id'],'date'=>sync_core_datetime($r['date']),
                'ref_type'=>$r['ref_type'],'amount'=>$r['amount'] ?? null,'balance'=>$r['balance'] ?? null,
                'description'=>$r['description'] ?? null,'reason'=>$r['reason'] ?? null,
                'first_party_id'=>$r['first_party_id'] ?? null,'second_party_id'=>$r['second_party_id'] ?? null,
            ];
        }
        foreach (finance_trades($fetch, $url . 'transactions/' . SYNC_CORE_DS) as $id=>$t) {
            $records['wallet_transactions'][] = [
                'transaction_id'=>$id,'corporation_id'=>$corp,'division'=>$n,'client_id'=>$t['client_id'],
                'date'=>sync_core_datetime($t['date']),'is_buy'=>!empty($t['is_buy']) ? 1 : 0,
                'journal_ref_id'=>$t['journal_ref_id'] ?? null,'location_id'=>$t['location_id'],
                'quantity'=>$t['quantity'],'type_id'=>$t['type_id'],'unit_price'=>$t['unit_price'],
            ];
        }
    }

    // Do not replace a good import with seven balances and a partial history.
    $total = ['fetched'=>0,'inserted'=>0,'updated'=>0,'failed'=>0];
    if (!$db->begin_transaction()) throw new RuntimeException('Cannot begin wallet update');
    try {
        foreach ($records as $table=>$rows) {
            if (!$rows) continue;
            $fields = array_keys(reset($rows));
            $stats = sync_core_upsert($db, $table, $fields, array_fill_keys($fields,'s'), $rows);
            if ($stats['failed']) throw new RuntimeException('Could not store '.$table);
            $total['fetched'] += count($rows);
            foreach ($stats as $key=>$value) $total[$key] += $value;
        }
        if (!$db->commit()) throw new RuntimeException('Could not commit wallet import');
    } catch (Throwable $e) {
        $db->rollback();
        throw $e;
    }
    return $total;
}

// Freeze the first available price, recipe and rate for a delivered job.
// A later price refresh must not rewrite previous months.
function finance_capture_basis(mysqli $db, int $corp): void {
    $settings = api_resolve_settings_root(api_load_server_settings() ?? [])['income'] ?? [];
    $rates = $settings['hourlyRates'] ?? [];
    $case = 'CASE j.activity_id ';
    foreach ([1=>'manufacturing',3=>'research',4=>'research',5=>'copying',8=>'invention',9=>'reaction',11=>'reaction'] as $id=>$key) {
        $rate = is_numeric($rates[$key] ?? null) ? max(0,(float)$rates[$key]) : 'NULL';
        $case .= "WHEN $id THEN $rate ";
    }
    $case .= 'ELSE NULL END';
    $weekend = max(1, (float)($settings['bonusRates']['weekendMultiplier'] ?? 1));
    $base = "INSERT INTO industry_job_basis (corporation_id,job_id,units_per_run,unit_price,materials_per_run,hourly_rate,multiplier,captured_at)
        SELECT j.corporation_id,j.job_id,%s,$case,IF(WEEKDAY(j.start_date)>=5,$weekend,1),UTC_TIMESTAMP()
        FROM industry_jobs j %s
        WHERE j.corporation_id=$corp AND j.status='delivered'
        ON DUPLICATE KEY UPDATE
          units_per_run=COALESCE(industry_job_basis.units_per_run,VALUES(units_per_run)),
          unit_price=COALESCE(industry_job_basis.unit_price,VALUES(unit_price)),
          materials_per_run=COALESCE(industry_job_basis.materials_per_run,VALUES(materials_per_run))";
    $sql = sprintf($base,
        "p.quantity,COALESCE(NULLIF(price.average_price,0),NULLIF(price.adjusted_price,0)),recipe.cost",
        "LEFT JOIN EveStaticData.industryActivityProducts p ON p.typeID=j.blueprint_type_id
           AND p.activityID=j.activity_id AND p.productTypeID=j.product_type_id
         LEFT JOIN market_prices price ON price.type_id=j.product_type_id
         LEFT JOIN (
           SELECT a.typeID,a.activityID,
             IF(COUNT(*)=COUNT(COALESCE(NULLIF(m.average_price,0),NULLIF(m.adjusted_price,0))),
                SUM(a.quantity*COALESCE(NULLIF(m.average_price,0),NULLIF(m.adjusted_price,0))),NULL) AS cost
           FROM EveStaticData.industryActivityMaterials a
           LEFT JOIN market_prices m ON m.type_id=a.materialTypeID
           GROUP BY a.typeID,a.activityID
         ) recipe ON recipe.typeID=j.blueprint_type_id AND recipe.activityID=j.activity_id");
    if (!$db->query($sql)) {
        if (!in_array($db->errno,[1049,1142,1146],true) || !$db->query(sprintf($base,'NULL,NULL,NULL',''))) {
            throw new RuntimeException('Could not capture industry valuations: '.$db->error);
        }
    }
}
