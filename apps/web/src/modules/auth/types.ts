export type User = {
    id: string;
    username: string;
    role: string;
};

export type LoginResponse = {
    code: number;
    message: string;
    data: {
        token: string;
        user: User;
    };
};
