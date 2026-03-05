package jwt

import (
	"errors"
	"time"

	jwt_lib "github.com/golang-jwt/jwt/v5"
)

var (
	ErrInvalidToken = errors.New("invalid or expired token")
)

type Claims struct {
	UserID string `json:"user_id"`
	Role   string `json:"role"`
	jwt_lib.RegisteredClaims
}

func GenerateToken(secretKey string, userID string, role string, expireDuration time.Duration) (string, error) {
	claims := Claims{
		UserID: userID,
		Role:   role,
		RegisteredClaims: jwt_lib.RegisteredClaims{
			ExpiresAt: jwt_lib.NewNumericDate(time.Now().Add(expireDuration)),
			IssuedAt:  jwt_lib.NewNumericDate(time.Now()),
		},
	}
	token := jwt_lib.NewWithClaims(jwt_lib.SigningMethodHS256, claims)
	return token.SignedString([]byte(secretKey))
}

func ParseToken(tokenStr string, secretKey string) (*Claims, error) {
	token, err := jwt_lib.ParseWithClaims(tokenStr, &Claims{}, func(t *jwt_lib.Token) (interface{}, error) {
		return []byte(secretKey), nil
	})

	if err != nil {
		return nil, err
	}

	if claims, ok := token.Claims.(*Claims); ok && token.Valid {
		return claims, nil
	}

	return nil, ErrInvalidToken
}
