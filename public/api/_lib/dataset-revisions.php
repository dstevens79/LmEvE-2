<?php
declare(strict_types=1);

// Bound to one authenticated session and its effective grants. Only the
// one-way digest is sent to the client. Never persist a session cookie.
function dataset_scope(array $user): string {
    $keys=['id','character_id','corporation_id','auth_method','role','role_permissions','eve_role_groups',
        'eve_is_ceo','corp_home_station_id','scopes','is_admin','is_active'];
    $parts=[session_id(),__DIR__];
    foreach ($keys as $k) $parts[]=$user[$k]??null;
    return hash('sha256',json_encode($parts,JSON_THROW_ON_ERROR));
}

// Provision a random 32-byte file outside the web root. Without it the
// browser still uses its in-memory cache, never unencrypted disk storage.
function dataset_grants(array $user): ?array {
    $root=@file_get_contents('/var/lib/lmeve2/snapshot.key');
    if (!is_string($root) || strlen($root)!==32) return null;
    $corp=(int)($user['corporation_id']??0);
    $pilot=(int)($user['character_id']??0);
    if (!$corp || !$pilot || $user['auth_method']!=='esi') return null;
    $bind=static function(array $fields) use ($root) {
        $secret=hash_hmac('sha256',json_encode($fields,JSON_THROW_ON_ERROR),$root,true);
        return ['id'=>hash('sha256',$secret),'key'=>base64_encode($secret)];
    };
    $db=api_get_db_config([]);
    $origin=[__DIR__,$db['host'],$db['port'],$db['database'],$corp];
    $director=api_is_site_admin($user)||api_is_eve_director($user);
    $permissions=[$user['role']??null,$user['role_permissions']??[],api_hangar_filter($user),
        api_wallet_division_filter($user,'division',false),api_can_manage_manufacturing($user),$director];
    $private=$bind([$origin,'private',$user['id'],$pilot,$permissions,$user['scopes']??[],$user['eve_role_groups']??[]]);
    // Only interchange datasets for which the server returns the same rows.
    $grants=['scope'=>dataset_scope($user),'account'=>(string)$user['id'],'pilot'=>(string)$pilot,'corp'=>(string)$corp,
        'private'=>$private,
        'Members'=>$bind([$origin,'members',$director]),
        'Assets'=>$bind([$origin,'assets',api_hangar_filter($user)]),
        'market'=>$bind([$origin,'market',$permissions])];
    if (api_can_manage_manufacturing($user)) $grants['IndustryJobs']=$bind([$origin,'allJobs']);
    return $grants;
}

function dataset_commit(mysqli $db,int $corp,string $key,string $digest): void {
    $stmt=$db->prepare("INSERT INTO dataset_revisions (corporation_id,dataset,fingerprint,changed_at)
        VALUES(?,?,?,UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE
        revision=revision+(fingerprint<>VALUES(fingerprint)),
        changed_at=IF(fingerprint<>VALUES(fingerprint),UTC_TIMESTAMP(),changed_at),
        fingerprint=VALUES(fingerprint)");
    $stmt->bind_param('iss',$corp,$key,$digest);
    if (!$stmt->execute()) throw new RuntimeException('Revision update failed');
    $stmt->close();
}

// Only called after a confirmed user edit. A failed cache notification must
// never make the user repeat a successful write.
function dataset_changed(mysqli $db,int $corp,string $key): void {
    try { dataset_commit($db,$corp,$key,bin2hex(random_bytes(32))); }
    catch(Throwable $e) { error_log('Cache revision unavailable for '.$key); }
}

// Database-side order-independent fingerprints run in the sync worker only.
// Exclude row IDs and bookkeeping timestamps rewritten even on unchanged data.
function dataset_after_sync(mysqli $db,int $corp,string $segment): void {
    $map=[
        'killmails'=>['corp_kill_feed'],
        'assets'=>['assets','corporation_asset_names','corporation_divisions','corporation_location_names'],
        'members'=>['members','corporation_title_catalog'],
        'industry'=>['industry_jobs','industry_job_basis','corporation_location_names'],
        'pricing'=>['market_prices','industry_job_basis'],
        'wallets'=>['wallet_divisions','wallet_journal','wallet_transactions','corporation_divisions'],
        'market'=>['market_orders','market_order_history'],
        'contracts'=>['contracts'],
        'structures'=>['structures'],
    ];
    if (in_array($segment,['structures','market','wallets','members'],true)) $map[$segment][]='corporation_location_names';
    foreach ($map[$segment]??[] as $table) {
        $owner=$table==='market_prices'?0:$corp;
        try {
            $columns=[];
            $fields=$db->query("SHOW COLUMNS FROM `$table`");
            foreach ($fields as $r) {
                $k=$r['Field'];
                if ($k==='tracking_at') { $columns[]='tracking_at IS NOT NULL'; continue; }
                if (!in_array($k,['id','updated_date','last_updated','checked_at','captured_at','created_date'],true))
                    $columns[]='`'.str_replace('`','``',$k).'`';
            }
            $where=$owner?" WHERE corporation_id=$owner":'';
            $json='JSON_ARRAY('.implode(',',$columns).')';
            $row=$db->query("SELECT COUNT(*),BIT_XOR(CAST(CONV(LEFT(SHA2($json,256),16),16,10) AS UNSIGNED)),
                SUM(CRC32($json)) FROM `$table`$where")->fetch_row();
            dataset_commit($db,$owner,$table,hash('sha256',json_encode($row)));
        } catch(Throwable $e) {
            error_log('Rechecking '.$table.' after sync: '.$e->getMessage());
            dataset_changed($db,$owner,$table);
        }
    }
}
