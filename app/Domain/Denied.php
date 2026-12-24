<?php
declare(strict_types=1);

namespace Vx\Domain;

/** A user-facing refusal (bad input or missing permission). Its message is safe to show. */
final class Denied extends \RuntimeException
{
    public int $status;

    public function __construct(string $message, int $status = 403)
    {
        parent::__construct($message);
        $this->status = $status;
    }
}
