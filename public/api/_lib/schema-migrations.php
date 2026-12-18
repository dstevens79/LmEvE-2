<?php
declare(strict_types=1);

// Run only from the explicit schema upgrade after creating missing tables.
function required_upgrade_columns(): array {
  return [
    'users'=>['eve_owner_hash'=>'CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL'],
    'corporations'=>[
      'last_sync'=>'DATETIME NULL','last_sync_process'=>'VARCHAR(50) NULL',
      'last_sync_items'=>'INT NULL','last_sync_error'=>'TEXT NULL',
    ],
    'corporation_esi_grants' => ['authorized_at' => 'DATETIME NULL DEFAULT NULL'],
    'members' => ['tracking_at' => 'DATETIME NULL DEFAULT NULL'],
    'wallet_transactions' => [
      'is_personal'     => 'BOOLEAN NOT NULL DEFAULT FALSE',
      'division'        => "INT",
      'client_name'     => "VARCHAR(255) NULL DEFAULT NULL",
      'location_name'   => "VARCHAR(255) NULL DEFAULT NULL",
      'type_name'       => "VARCHAR(255) NULL DEFAULT NULL",
    ],
    'mining_ledger' => [
      'character_name'  => "VARCHAR(255) NULL DEFAULT NULL",
      'type_name'       => "VARCHAR(255) NULL DEFAULT NULL",
      'system_name'     => "VARCHAR(255) NULL DEFAULT NULL",
    ],
    'contracts' => [
      'acceptor_id'     => "BIGINT NULL DEFAULT NULL",
    ],
    'killmails' => [
      'victim_character_id'   => "BIGINT NULL DEFAULT NULL",
      'victim_damage_taken'   => "BIGINT NULL DEFAULT NULL",
      'final_blow_character_id' => "BIGINT NULL DEFAULT NULL",
    ],
  ];
}

function upgrade_existing_tables(mysqli $db): void {
  foreach (required_upgrade_columns() as $table=>$columns) {
    $result=$db->query("SHOW COLUMNS FROM `$table`");
    if (!$result) api_fail(500,"Cannot inspect $table.");
    $present=array_column($result->fetch_all(MYSQLI_ASSOC),'Field');
    foreach ($columns as $column=>$definition) {
      if (!in_array($column,$present,true) && !$db->query("ALTER TABLE `$table` ADD COLUMN `$column` $definition"))
        api_fail(500,"Cannot add $table.$column. Check ALTER permission.");
    }
  }
  $keys=$db->query("SHOW INDEX FROM contract_items WHERE Key_name='idx_contract_record'");
  if (!$keys) api_fail(500,'Cannot inspect contract indexes.');
  if ($keys->num_rows) {
    $rows=$keys->fetch_all(MYSQLI_ASSOC);
    if ($rows[0]['Non_unique'] || array_column($rows,'Column_name')!==['contract_id','record_id'])
      api_fail(409,'Check the existing idx_contract_record index before upgrading.');
    return;
  }
  $duplicates=$db->query("SELECT 1 FROM contract_items WHERE record_id IS NOT NULL
    GROUP BY contract_id,record_id HAVING COUNT(*)>1 LIMIT 1");
  if (!$duplicates || $duplicates->num_rows)
    api_fail(409,'Check duplicate contract item records and reconcile them before retrying. No rows were removed.');
  if (!$db->query('ALTER TABLE contract_items ADD UNIQUE KEY idx_contract_record (contract_id,record_id)'))
    api_fail(500,'Cannot create the contract item index.');
}
