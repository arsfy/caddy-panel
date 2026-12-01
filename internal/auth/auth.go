package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/labstack/echo/v5"
	"golang.org/x/crypto/argon2"
	"golang.org/x/crypto/bcrypt"

	"caddy-panel/internal/db/gen/client"
	"caddy-panel/internal/db/gen/model"
	"caddy-panel/internal/db/gen/query"
)

const (
	SessionCookieName = "caddy_panel_session"
	SessionTTL        = 24 * time.Hour * 7
	ContextAdminKey   = "admin_session"
)

type SessionContext struct {
	UserID    int
	Username  string
	CSRFToken string
	TokenHash string
}

type Manager struct {
	db       *client.Client
	username string
}

func NewManager(db *client.Client, username string) *Manager {
	if username == "" {
		username = "admin"
	}
	return &Manager{
		db:       db,
		username: username,
	}
}

// BootstrapAdmin loads the initial password hash from Compose secret file (or fallback env)
// and seeds/updates the single admin record in SQLite.
func (m *Manager) BootstrapAdmin(ctx context.Context, secretFilePath, fallbackEnvHash string) error {
	rawHash := ""
	if secretFilePath != "" {
		if b, err := os.ReadFile(secretFilePath); err == nil {
			rawHash = strings.TrimSpace(string(b))
		}
	}
	if rawHash == "" {
		rawHash = strings.TrimSpace(fallbackEnvHash)
	}
	if rawHash == "" {
		return fmt.Errorf("admin password hash secret not found (checked file %q and ADMIN_PASSWORD_HASH)", secretFilePath)
	}
	// Normalize accidental $$ escaping from docker-compose env interpolation
	if strings.HasPrefix(rawHash, "$$2") {
		rawHash = strings.ReplaceAll(rawHash, "$$", "$")
	}
	if err := ValidateHashFormat(rawHash); err != nil {
		return err
	}

	fp := sha256Hex(rawHash)
	existing, err := m.db.AdminUser.Query().
		Where(query.AdminUser.Username.Equals(m.username)).
		Take(1).
		Do(ctx)
	if err != nil {
		return fmt.Errorf("query admin user: %w", err)
	}

	if len(existing) == 0 {
		_, err := m.db.AdminUser.Create().
			Set(
				query.AdminUser.Username.Set(m.username),
				query.AdminUser.PasswordHash.Set(rawHash),
				query.AdminUser.SecretFingerprint.Set(fp),
			).
			Do(ctx)
		return err
	}

	u := existing[0]
	// If the Compose secret changed since last boot, sync the new secret hash
	if u.SecretFingerprint != fp {
		_, err := m.db.AdminUser.Update().
			Where(query.AdminUser.Id.Equals(u.Id)).
			Set(
				query.AdminUser.PasswordHash.Set(rawHash),
				query.AdminUser.SecretFingerprint.Set(fp),
			).
			Do(ctx)
		return err
	}
	return nil
}

func ValidateHashFormat(h string) error {
	if strings.HasPrefix(h, "$2a$") || strings.HasPrefix(h, "$2b$") || strings.HasPrefix(h, "$2y$") {
		return nil
	}
	if strings.HasPrefix(h, "$argon2id$") {
		return nil
	}
	if strings.HasPrefix(h, "sha256:") && len(strings.TrimPrefix(h, "sha256:")) == 64 {
		return nil
	}
	return fmt.Errorf("unsupported password hash format (expected bcrypt $2a$/$2b$, $argon2id$, or sha256:<hex>)")
}

func VerifyPassword(password, storedHash string) bool {
	if strings.HasPrefix(storedHash, "$2a$") || strings.HasPrefix(storedHash, "$2b$") || strings.HasPrefix(storedHash, "$2y$") {
		return bcrypt.CompareHashAndPassword([]byte(storedHash), []byte(password)) == nil
	}
	if strings.HasPrefix(storedHash, "$argon2id$") {
		return verifyArgon2id(password, storedHash)
	}
	if strings.HasPrefix(storedHash, "sha256:") {
		want := strings.TrimPrefix(storedHash, "sha256:")
		got := sha256Hex(password)
		return subtle.ConstantTimeCompare([]byte(strings.ToLower(want)), []byte(got)) == 1
	}
	return false
}

func verifyArgon2id(password, encoded string) bool {
	// Standard format: $argon2id$v=19$m=65536,t=3,p=4$<salt_b64>$<hash_b64>
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var memory uint32
	var iterations uint32
	var parallelism uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iterations, &parallelism); err != nil {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil {
		return false
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil {
		return false
	}
	got := argon2.IDKey([]byte(password), salt, iterations, memory, parallelism, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

func HashPasswordBcrypt(password string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func (m *Manager) Login(ctx context.Context, username, password, ipAddr, userAgent string) (rawToken string, sess *model.Session, err error) {
	if username == "" {
		username = m.username
	}
	users, err := m.db.AdminUser.Query().
		Where(query.AdminUser.Username.Equals(username)).
		Take(1).
		Do(ctx)
	if err != nil {
		return "", nil, err
	}
	if len(users) == 0 || !VerifyPassword(password, users[0].PasswordHash) {
		return "", nil, errors.New("invalid credentials")
	}

	rawToken, err = randomHex(32)
	if err != nil {
		return "", nil, err
	}
	csrfToken, err := randomHex(24)
	if err != nil {
		return "", nil, err
	}
	tokenHash := sha256Hex(rawToken)
	expiresAt := time.Now().UTC().Add(SessionTTL)

	// Opportunistically purge expired sessions
	_, _ = m.db.Session.Delete().
		Where(query.Session.ExpiresAt.Lt(time.Now().UTC())).
		DoMany(ctx)

	_, err = m.db.Session.Create().
		Set(
			query.Session.UserId.Set(users[0].Id),
			query.Session.TokenHash.Set(tokenHash),
			query.Session.CsrfToken.Set(csrfToken),
			query.Session.IpAddress.Set(ipAddr),
			query.Session.UserAgent.Set(truncate(userAgent, 255)),
			query.Session.ExpiresAt.Set(expiresAt),
		).
		Do(ctx)
	if err != nil {
		return "", nil, err
	}
	created, err := m.db.Session.FindUnique(ctx, query.Session.TokenHash.Equals(tokenHash))
	if err != nil {
		return "", nil, err
	}
	return rawToken, created, nil
}

func (m *Manager) Logout(ctx context.Context, rawToken string) error {
	if rawToken == "" {
		return nil
	}
	tokenHash := sha256Hex(rawToken)
	_, err := m.db.Session.Delete().
		Where(query.Session.TokenHash.Equals(tokenHash)).
		DoMany(ctx)
	return err
}

func (m *Manager) AuthenticateRequest(c *echo.Context) (*SessionContext, error) {
	ck, err := c.Cookie(SessionCookieName)
	if err != nil || ck.Value == "" {
		return nil, errors.New("missing session cookie")
	}
	tokenHash := sha256Hex(ck.Value)
	ctx := c.Request().Context()
	sessions, err := m.db.Session.Query().
		Where(query.Session.TokenHash.Equals(tokenHash)).
		Take(1).
		Do(ctx)
	if err != nil || len(sessions) == 0 {
		return nil, errors.New("invalid session")
	}
	sess := sessions[0]
	if time.Now().UTC().After(sess.ExpiresAt) {
		_, _ = m.db.Session.Delete().Where(query.Session.Id.Equals(sess.Id)).Do(ctx)
		return nil, errors.New("session expired")
	}

	users, err := m.db.AdminUser.Query().
		Where(query.AdminUser.Id.Equals(sess.UserId)).
		Take(1).
		Do(ctx)
	if err != nil || len(users) == 0 {
		return nil, errors.New("admin user missing")
	}

	return &SessionContext{
		UserID:    users[0].Id,
		Username:  users[0].Username,
		CSRFToken: sess.CsrfToken,
		TokenHash: tokenHash,
	}, nil
}

func (m *Manager) Middleware() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			path := c.Request().URL.Path
			if !strings.HasPrefix(path, "/api/") ||
				path == "/api/v1/auth/login" ||
				path == "/api/v1/auth/me" {
				return next(c)
			}

			sc, err := m.AuthenticateRequest(c)
			if err != nil {
				return c.JSON(http.StatusUnauthorized, map[string]any{
					"code":    "UNAUTHORIZED",
					"message": "Please sign in to the control panel first",
				})
			}

			method := c.Request().Method
			if method == http.MethodPost || method == http.MethodPut ||
				method == http.MethodPatch || method == http.MethodDelete {
				csrf := c.Request().Header.Get("X-CSRF-Token")
				if subtle.ConstantTimeCompare([]byte(csrf), []byte(sc.CSRFToken)) != 1 {
					return c.JSON(http.StatusForbidden, map[string]any{
						"code":    "CSRF_INVALID",
						"message": "Invalid or expired CSRF token; please refresh the page and try again",
					})
				}
			}

			c.Set(ContextAdminKey, sc)
			return next(c)
		}
	}
}

func GetSession(c *echo.Context) *SessionContext {
	if v := c.Get(ContextAdminKey); v != nil {
		if sc, ok := v.(*SessionContext); ok {
			return sc
		}
	}
	return &SessionContext{Username: "admin"}
}

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func randomHex(nBytes int) (string, error) {
	b := make([]byte, nBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max]
}
