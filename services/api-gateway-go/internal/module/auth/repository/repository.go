package repository

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"quantagent/services/api-gateway-go/internal/module/auth/dto"
)

var ErrUserNotFound = errors.New("user not found")

type Repository interface {
	GetUserByUsername(ctx context.Context, username string) (dto.User, string, error)
	CreateUser(ctx context.Context, user dto.User, passwordHash string) error
	InitSchema(ctx context.Context) error
}

type mysqlRepo struct {
	db *sql.DB
}

type memoryRepo struct {
	users map[string]struct {
		User dto.User
		Hash string
	}
}

func NewRepository(db *sql.DB) Repository {
	if db == nil {
		return &memoryRepo{
			users: make(map[string]struct {
				User dto.User
				Hash string
			}),
		}
	}
	return &mysqlRepo{db: db}
}

// Memory Repo Implementation

func (m *memoryRepo) GetUserByUsername(ctx context.Context, username string) (dto.User, string, error) {
	record, ok := m.users[username]
	if !ok {
		return dto.User{}, "", ErrUserNotFound
	}
	return record.User, record.Hash, nil
}

func (m *memoryRepo) CreateUser(ctx context.Context, user dto.User, passwordHash string) error {
	m.users[user.Username] = struct {
		User dto.User
		Hash string
	}{User: user, Hash: passwordHash}
	return nil
}

func (m *memoryRepo) InitSchema(ctx context.Context) error {
	return nil
}

// MySQL Repo Implementation

func (m *mysqlRepo) InitSchema(ctx context.Context) error {
	query := `
CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(50) PRIMARY KEY,
    username VARCHAR(100) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(50) NOT NULL DEFAULT 'user',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
`
	_, err := m.db.ExecContext(ctx, query)
	return err
}

func (m *mysqlRepo) GetUserByUsername(ctx context.Context, username string) (dto.User, string, error) {
	query := `SELECT id, username, role, password_hash FROM users WHERE username = ?`
	row := m.db.QueryRowContext(ctx, query, username)

	var user dto.User
	var hash string
	err := row.Scan(&user.ID, &user.Username, &user.Role, &hash)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dto.User{}, "", ErrUserNotFound
		}
		return dto.User{}, "", err
	}
	return user, hash, nil
}

func (m *mysqlRepo) CreateUser(ctx context.Context, user dto.User, passwordHash string) error {
	query := `INSERT INTO users (id, username, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)`
	_, err := m.db.ExecContext(ctx, query, user.ID, user.Username, user.Role, passwordHash, time.Now())
	return err
}
