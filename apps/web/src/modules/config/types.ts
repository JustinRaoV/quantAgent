export type ConfigItem = {
    key: string;
    value: string;
};

export type GetConfigsResponse = {
    code: number;
    message: string;
    data: {
        configs: ConfigItem[];
    };
};

export type SetConfigsRequest = {
    configs: ConfigItem[];
};
