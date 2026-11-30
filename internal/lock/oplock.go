package lock

import (
	"sync"
	"time"
)

type LockInfo struct {
	Locked    bool      `json:"locked"`
	Operation string    `json:"operation,omitempty"` // "publish", "rollback", "switch"
	Actor     string    `json:"actor,omitempty"`
	TaskID    string    `json:"taskId,omitempty"`
	StartedAt time.Time `json:"startedAt,omitempty"`
}

// OperationLock coordinates mutually exclusive publish, rollback, and binary switch operations.
type OperationLock struct {
	mu      sync.Mutex
	current *LockInfo
}

func NewOperationLock() *OperationLock {
	return &OperationLock{}
}

func (l *OperationLock) TryAcquire(operation, actor, taskID string) (func(), *LockInfo) {
	l.mu.Lock()
	defer l.mu.Unlock()

	if l.current != nil && l.current.Locked {
		cp := *l.current
		return nil, &cp
	}

	info := &LockInfo{
		Locked:    true,
		Operation: operation,
		Actor:     actor,
		TaskID:    taskID,
		StartedAt: time.Now().UTC(),
	}
	l.current = info

	released := false
	release := func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		if !released && l.current == info {
			released = true
			l.current = nil
		}
	}
	return release, nil
}

func (l *OperationLock) Status() LockInfo {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.current == nil {
		return LockInfo{Locked: false}
	}
	return *l.current
}
