package service

import (
	"context"

	"quantagent/services/api-gateway-go/internal/module/market_data/dto"
	"quantagent/services/api-gateway-go/internal/module/market_data/repository"
)

type Service interface {
	GetKLines(ctx context.Context, req dto.GetKLinesRequest) (dto.GetKLinesResponse, error)
	GetSymbols(ctx context.Context, req dto.ListSymbolsRequest) (dto.ListSymbolsResponse, error)
	GetSectors(ctx context.Context) (dto.ListSectorsResponse, error)
	GetOverview(ctx context.Context) (dto.MarketOverviewResponse, error)
	WarmupUniverse(ctx context.Context) (int, error)
}

type service struct {
	repo repository.Repository
}

func NewService(repo repository.Repository) Service {
	return &service{repo: repo}
}

func (s *service) GetKLines(ctx context.Context, req dto.GetKLinesRequest) (dto.GetKLinesResponse, error) {
	items, err := s.repo.ListKLines(ctx, req)
	if err != nil {
		return dto.GetKLinesResponse{}, err
	}

	return dto.GetKLinesResponse{
		Symbol:   req.Symbol,
		Interval: req.Interval,
		Items:    items,
	}, nil
}

func (s *service) GetSymbols(ctx context.Context, req dto.ListSymbolsRequest) (dto.ListSymbolsResponse, error) {
	items, err := s.repo.ListSymbols(ctx, req)
	if err != nil {
		return dto.ListSymbolsResponse{}, err
	}

	total := len(items)
	if req.Keyword == "" && req.Industry == "" {
		if universeCount, warmupErr := s.repo.WarmupUniverse(ctx); warmupErr == nil && universeCount > total {
			total = universeCount
		}
	}

	return dto.ListSymbolsResponse{
		Items: items,
		Total: total,
	}, nil
}

func (s *service) GetSectors(ctx context.Context) (dto.ListSectorsResponse, error) {
	items, err := s.repo.ListSectors(ctx)
	if err != nil {
		return dto.ListSectorsResponse{}, err
	}
	return dto.ListSectorsResponse{
		Items: items,
		Total: len(items),
	}, nil
}

func (s *service) GetOverview(ctx context.Context) (dto.MarketOverviewResponse, error) {
	items, err := s.repo.ListOverview(ctx)
	if err != nil {
		return dto.MarketOverviewResponse{}, err
	}
	return dto.MarketOverviewResponse{
		Items: items,
		Total: len(items),
	}, nil
}

func (s *service) WarmupUniverse(ctx context.Context) (int, error) {
	return s.repo.WarmupUniverse(ctx)
}
