package core

import "time"

// Experiment pairs two independent runs of one prepared configuration.
type Experiment struct {
	ID          string
	Workspace   string
	Project     string
	User        string
	Key         string
	Fingerprint string
	Created     time.Time
	Connected   string
	Baseline    string
}
