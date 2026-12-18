<?php
declare(strict_types=1);

function report_period(array $payload): array {
    if (isset($payload['range'])) {
        $range=$payload['range'];
        $lengths=['1d'=>'P1D','1w'=>'P7D','3m'=>'P3M','6m'=>'P6M','1y'=>'P12M'];
        if (!is_string($range) || !isset($lengths[$range])) api_fail(400,'Invalid report range');
        $end=new DateTimeImmutable('now',new DateTimeZone('UTC'));
        $start=$end->sub(new DateInterval($lengths[$range]));
        if (in_array($range,['3m','6m','1y'],true) && $start->format('j')!=$end->format('j')) {
            $start=$start->modify('last day of previous month');
        }
        $from=$start->format('Y-m-d H:i:s');
        return [$end->format('Y-m'),$from,$end->modify('+1 second')->format('Y-m-d H:i:s'),$from];
    }
    $month = $payload['month'] ?? gmdate('Y-m');
    if (!is_string($month) || !preg_match('/^20[0-9]{2}-(0[1-9]|1[0-2])$/D', $month)) {
        api_fail(400, 'Choose a calendar month');
    }
    $start = new DateTimeImmutable($month.'-01', new DateTimeZone('UTC'));
    return [$month, $start->format('Y-m-d'), $start->modify('+1 month')->format('Y-m-d'),
        $start->modify('-11 months')->format('Y-m-d')];
}

function report_rows(mysqli $db, string $query): array {
    $result = $db->query($query);
    if (!$result) throw new RuntimeException('Monthly report query failed: '.$db->error);
    return $result->fetch_all(MYSQLI_ASSOC);
}
